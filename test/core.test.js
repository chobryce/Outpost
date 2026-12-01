import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameCore, buildPgn, describeResult, FIRST_MOVE_MS } from '../public/js/shared/game-core.js';
import { parseTc, speedOf, tcId, sanitizeGameplay, PIECE_SETS } from '../public/js/shared/constants.js';
import { sanitizeTheme, mapLichessPrefs, PRESETS } from '../public/js/shared/themes.js';
import { hotp, base32Decode, base32Encode, verifyTotp } from '../server/auth/totp.js';

const play = (g, moves, t0 = 1000, step = 1000) => { let t = t0; for (const m of moves) { t += step; const r = g.tryMove(m, t); assert.ok(r.ok, `${m}: ${r.error}`); } return t; };

test('clocks start after both first moves, increment is added', () => {
  const g = new GameCore(parseTc('3+2'), 0);
  const t = play(g, ['e2e4', 'e7e5', 'g1f3'], 0, 1000);
  assert.equal(g.clock.w, 180000 - 1000 + 2000);
  assert.equal(g.clock.b, 180000);
  assert.equal(g.remaining('b', t + 5000), 175000);
});

test('first-move timeout aborts; flagging vs. a lone king is a draw', () => {
  const g = new GameCore(parseTc('1+0'), 0);
  assert.equal(g.checkTime(FIRST_MOVE_MS + 1), true);
  assert.equal(g.status, 'aborted');
  const d = new GameCore(parseTc('1+0'), 0);
  d.chess.load('8/8/8/8/8/5k2/8/R3K3 w - - 0 1');
  d.moves = ['a1a2', 'f3f4']; // pretend both sides moved so the clock runs
  d.turnStart = 0;
  d.chess.load('8/8/8/8/5k2/8/R7/4K3 w - - 0 1'); // white (with the rook) flags; black's lone king can't win
  assert.equal(d.checkTime(60_001), true);
  assert.equal(d.result, '1/2-1/2');
  assert.equal(d.termination, 'timeoutDraw');
});

test('threefold repetition ends the game', () => {
  const g = new GameCore(parseTc('10+0'), 0);
  play(g, ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']);
  assert.equal(g.termination, 'repetition');
  assert.equal(g.result, '1/2-1/2');
});

test('promotion needs an explicit piece and works', () => {
  const g = new GameCore(parseTc('unlimited'), 0);
  g.chess.load('8/P6k/8/8/8/8/8/K7 w - - 0 1');
  assert.equal(g.tryMove('a7a8', 10).ok, false);
  assert.equal(g.tryMove('a7a8q', 10).ok, true);
  assert.equal(g.sans[0], 'a8=Q');
});

test('PGN escapes tags and includes clocks', () => {
  const g = new GameCore(parseTc('5+0'), 0);
  play(g, ['f2f3', 'e7e5', 'g2g4', 'd8h4']);
  const pgn = buildPgn({ site: 'x', white: 'a"b', black: 'c\\d', result: g.result, tc: g.tc, rated: false, sans: g.sans, clockLog: g.clockLog, termination: g.termination, terminationText: describeResult(g.termination, g.winner, { w: 'a', b: 'c' }) });
  assert.match(pgn, /\[White "a\\"b"\]/);
  assert.match(pgn, /\[Black "c\\\\d"\]/);
  assert.match(pgn, /2\.\s+g4\s+\{\[%clk 0:04:59\]\}\s+Qh4#\s+\{\[%clk 0:04:59\]\}\s+0-1/);
  assert.match(pgn, /\[TimeControl "300\+0"\]/);
});

test('time controls and speeds', () => {
  assert.deepEqual(parseTc('0.5+0'), { initial: 30000, increment: 0 });
  assert.equal(parseTc('0+0'), null);
  assert.equal(parseTc('181+0'), null);
  assert.equal(speedOf(parseTc('3+2')), 'blitz');
  assert.equal(speedOf(parseTc('10+5')), 'rapid');
  assert.equal(tcId(parseTc('2+1')), '2+1');
  assert.equal(sanitizeGameplay({ premove: 'yes', autoQueen: 'always', volume: 4 }).volume, 1);
});

test('theme validation drops piece images and foreign URLs; presets are valid', () => {
  const t = sanitizeTheme({ pieces: { white: { kind: 'image', color: 'red' } }, board: { light: { kind: 'image', image: 'https://x/y.png' } } });
  assert.notEqual(t.pieces.white.kind, 'image');
  assert.notEqual(t.board.light.kind, 'image');
  for (const p of PRESETS) assert.deepEqual(sanitizeTheme(p.theme), p.theme, p.id);
  const m = mapLichessPrefs({ premove: false, autoQueen: 1, theme: 'green', is3d: true, theme3d: 'Marble', pieceSet3d: 'Glass' });
  assert.equal(m.gameplay.premove, false);
  assert.equal(m.gameplay.autoQueen, 'never');
  assert.equal(m.themeId, 'marble-hall');
  assert.equal(m.theme.pieces.white.kind, 'glass');
  assert.equal(m.gameplay.pieceSet, undefined);
  assert.equal(mapLichessPrefs({ pieceSet: 'letter' }).gameplay.pieceSet, 'letters');
  assert.equal(mapLichessPrefs({ pieceSet: 'cburnett' }).gameplay.pieceSet, undefined);
});

test('2D piece set: defaults to Outpost, only known sets are kept', () => {
  assert.equal(sanitizeGameplay({}).pieceSet, 'outpost');
  assert.equal(sanitizeGameplay({ pieceSet: 'pixel' }).pieceSet, 'pixel');
  assert.equal(sanitizeGameplay({ pieceSet: 'https://evil/x.png' }, { pieceSet: 'modern' }).pieceSet, 'modern');
  assert.deepEqual(PIECE_SETS.map((s) => s.id).sort(), [...new Set(PIECE_SETS.map((s) => s.id))].sort());
  assert.equal(PIECE_SETS[0].id, 'outpost');
  for (const s of PIECE_SETS) assert.equal(sanitizeGameplay({ pieceSet: s.id }).pieceSet, s.id);
});

test('TOTP matches RFC 6238 test vector and blocks replays', () => {
  const key = Buffer.from('12345678901234567890');
  assert.equal(hotp(key, Math.floor(59 / 30)), '287082');
  assert.equal(hotp(key, Math.floor(1111111109 / 30)), '081804');
  const secret = base32Encode(key);
  assert.deepEqual(base32Decode(secret), key);
  const now = 1111111109 * 1000;
  const c = verifyTotp(secret, '081804', 0, now);
  assert.ok(c);
  assert.equal(verifyTotp(secret, '081804', c, now), null);
});

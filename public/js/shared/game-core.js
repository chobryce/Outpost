// Authoritative chess game state + clocks. Used by the server and by the client's offline practice mode.
import { Chess } from 'chess.js';
import { speedOf, tcId } from './constants.js';

/** A side that has not made its first move within this window gets the game aborted. */
export const FIRST_MOVE_MS = 30_000;

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;

export const other = (c) => (c === 'w' ? 'b' : 'w');
export const colorName = (c) => (c === 'w' ? 'white' : 'black');

export class GameCore {
  /**
   * @param {{initial:number|null, increment:number}} tc  milliseconds; initial=null means no clock
   * @param {number} now
   */
  constructor(tc, now = Date.now()) {
    this.chess = new Chess();
    this.initial = tc.initial;
    this.increment = tc.increment || 0;
    this.timed = tc.initial != null;
    this.clock = this.timed ? { w: tc.initial, b: tc.initial } : null;
    this.turnStart = null; // when the running clock (side to move) started
    this.moves = []; // UCI
    this.sans = [];
    this.clockLog = []; // mover's remaining ms after each move
    this.status = 'started'; // 'started' | 'ended' | 'aborted'
    this.winner = null; // 'w' | 'b' | null
    this.termination = null;
    this.startedAt = now;
    this.lastMoveAt = now;
  }

  get tc() { return { initial: this.initial, increment: this.increment }; }
  get speed() { return speedOf(this.tc); }
  get tcId() { return tcId(this.tc); }
  get ply() { return this.moves.length; }
  get turn() { return this.chess.turn(); }
  get fen() { return this.chess.fen(); }
  get over() { return this.status !== 'started'; }
  get result() {
    if (this.status === 'aborted' || this.status === 'started') return '*';
    return this.winner === 'w' ? '1-0' : this.winner === 'b' ? '0-1' : '1/2-1/2';
  }

  /** Clocks only run once both sides have made a move (lichess/chess.com behaviour). */
  clockRunning() { return this.timed && this.status === 'started' && this.ply >= 2; }

  remaining(color, now = Date.now()) {
    if (!this.timed) return null;
    let ms = this.clock[color];
    if (this.clockRunning() && this.turn === color) ms -= now - this.turnStart;
    return Math.max(0, Math.round(ms));
  }

  clocksSnapshot(now = Date.now()) {
    if (!this.timed) return null;
    return { w: this.remaining('w', now), b: this.remaining('b', now) };
  }

  /** Deadline for the current side's first move, or null. */
  firstMoveDeadline() {
    if (this.status !== 'started' || this.ply >= 2 || !this.timed) return null;
    return this.lastMoveAt + FIRST_MOVE_MS;
  }

  /** When the side to move will flag (absolute ms), or null. */
  flagAt() {
    if (!this.clockRunning()) return null;
    return this.turnStart + this.clock[this.turn];
  }

  /**
   * Try to play a UCI move for the side to move.
   * @returns {{ok:true, move:object} | {ok:false, error:string}}
   */
  tryMove(uci, now = Date.now()) {
    if (this.status !== 'started') return { ok: false, error: 'The game is over.' };
    if (this.checkTime(now)) return { ok: false, error: 'Time is up.' };
    const m = UCI_RE.exec(String(uci || ''));
    if (!m) return { ok: false, error: 'Malformed move.' };
    let mv;
    try {
      mv = this.chess.move({ from: m[1], to: m[2], promotion: m[3] });
    } catch {
      return { ok: false, error: 'Illegal move.' };
    }
    const color = mv.color;
    const plyBefore = this.moves.length;
    if (this.timed && plyBefore >= 2) {
      this.clock[color] -= now - this.turnStart;
      this.clock[color] += this.increment;
    }
    this.moves.push(mv.from + mv.to + (mv.promotion || ''));
    this.sans.push(mv.san);
    this.clockLog.push(this.timed ? Math.max(0, Math.round(this.clock[color])) : null);
    this.lastMoveAt = now;
    if (this.timed && this.moves.length >= 2) this.turnStart = now;
    this.detectEnd(now);
    return { ok: true, move: mv };
  }

  detectEnd(now = Date.now()) {
    const c = this.chess;
    if (c.isCheckmate()) this.finish(other(c.turn()), 'checkmate', now);
    else if (c.isStalemate()) this.finish(null, 'stalemate', now);
    else if (c.isInsufficientMaterial()) this.finish(null, 'insufficient', now);
    else if (c.isThreefoldRepetition()) this.finish(null, 'repetition', now);
    else if (c.isDrawByFiftyMoves()) this.finish(null, 'fifty', now);
  }

  /** Flag or first-move abort. Returns true if the game ended. */
  checkTime(now = Date.now()) {
    if (this.status !== 'started') return false;
    const dl = this.firstMoveDeadline();
    if (dl != null && now >= dl) {
      this.abort('noStart');
      return true;
    }
    if (!this.clockRunning()) return false;
    const color = this.turn;
    if (this.clock[color] - (now - this.turnStart) > 0) return false;
    this.clock[color] = 0;
    this.turnStart = now;
    const winner = other(color);
    if (this.cannotMate(winner)) this.finish(null, 'timeoutDraw', now, true);
    else this.finish(winner, 'timeout', now, true);
    return true;
  }

  /** Simplified FIDE rule: a side with a lone king, or K+minor vs lone king, cannot win on time. */
  cannotMate(color) {
    const mine = [];
    const theirs = [];
    for (const row of this.chess.board()) for (const p of row) if (p && p.type !== 'k') (p.color === color ? mine : theirs).push(p.type);
    if (mine.length === 0) return true;
    if (mine.length === 1 && (mine[0] === 'n' || mine[0] === 'b') && theirs.length === 0) return true;
    return false;
  }

  finish(winner, termination, now = Date.now(), clockAlreadySettled = false) {
    if (this.status !== 'started') return;
    if (this.clockRunning() && !clockAlreadySettled) {
      const c = this.turn;
      this.clock[c] = Math.max(0, this.clock[c] - (now - this.turnStart));
      this.turnStart = now;
    }
    this.status = 'ended';
    this.winner = winner;
    this.termination = termination;
    this.endedAt = now;
  }

  abort(reason = 'aborted') {
    if (this.status !== 'started') return;
    this.status = 'aborted';
    this.winner = null;
    this.termination = reason === 'noStart' ? 'noStart' : 'aborted';
  }

  /** Aborting is only possible before both sides have moved. */
  canAbort() { return this.status === 'started' && this.ply < 2; }
  resign(color, now) { this.finish(other(color), 'resign', now); }
  drawByAgreement(now) { this.finish(null, 'agreement', now); }
  abandon(absentColor, now) { this.finish(other(absentColor), 'abandon', now); }
  claimDrawOnAbandon(now) { this.finish(null, 'abandonDraw', now); }

  /** Rebuild from stored moves (server restart). Time spent while the server was down is not charged. */
  static restore(tc, moves, clocks, now = Date.now()) {
    const g = new GameCore(tc, now);
    for (const uci of moves) {
      const r = g.tryMove(uci, now);
      if (!r.ok) break;
    }
    if (g.timed && clocks) {
      g.clock = { w: clocks.w, b: clocks.b };
      g.turnStart = now;
    }
    g.lastMoveAt = now;
    return g;
  }
}

/** Human readable outcome, e.g. "alice won by checkmate". names = { w, b } */
export function describeResult(termination, winner, names = { w: 'White', b: 'Black' }) {
  const W = winner ? names[winner] : '';
  switch (termination) {
    case 'checkmate': return `${W} won by checkmate`;
    case 'resign': return `${W} won by resignation`;
    case 'timeout': return `${W} won on time`;
    case 'abandon': return `${W} won after the opponent left`;
    case 'stalemate': return 'Draw by stalemate';
    case 'insufficient': return 'Draw by insufficient material';
    case 'repetition': return 'Draw by threefold repetition';
    case 'fifty': return 'Draw by the 50-move rule';
    case 'agreement': return 'Draw by agreement';
    case 'timeoutDraw': return 'Draw on time: no mating material left';
    case 'abandonDraw': return 'Draw after the opponent left';
    case 'noStart': return 'Aborted: a player didn’t make a first move';
    case 'aborted': return 'Game aborted';
    default: return '';
  }
}

const PGN_TERMINATION = {
  checkmate: 'Normal', resign: 'Normal', stalemate: 'Normal', insufficient: 'Normal', repetition: 'Normal',
  fifty: 'Normal', agreement: 'Normal', timeout: 'Time forfeit', timeoutDraw: 'Time forfeit',
  abandon: 'Abandoned', abandonDraw: 'Abandoned', aborted: 'Unterminated', noStart: 'Unterminated',
};

function clk(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const tenths = Math.floor((ms % 1000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}${ms < 20000 ? '.' + tenths : ''}`;
}

const pgnEscape = (s) => String(s ?? '?').replace(/\\/g, '\\\\').replace(/"/g, '\\"');

/**
 * Build a PGN that chess.com's "Load PGN" and lichess.org/paste both accept (incl. %clk comments).
 */
export function buildPgn(g) {
  const d = new Date(g.date || Date.now());
  const ymd = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
  const hms = d.toISOString().slice(11, 19);
  const speed = speedOf(g.tc);
  const tags = [
    ['Event', `${g.rated ? 'Rated' : 'Casual'} ${speed} game`],
    ['Site', g.site || '?'],
    ['Date', ymd],
    ['Round', '-'],
    ['White', g.white],
    ['Black', g.black],
    ['Result', g.result],
    ['UTCDate', ymd],
    ['UTCTime', hms],
  ];
  if (g.whiteElo) tags.push(['WhiteElo', String(g.whiteElo)]);
  if (g.blackElo) tags.push(['BlackElo', String(g.blackElo)]);
  if (g.whiteRatingDiff != null) tags.push(['WhiteRatingDiff', (g.whiteRatingDiff >= 0 ? '+' : '') + g.whiteRatingDiff]);
  if (g.blackRatingDiff != null) tags.push(['BlackRatingDiff', (g.blackRatingDiff >= 0 ? '+' : '') + g.blackRatingDiff]);
  tags.push(['TimeControl', g.tc?.initial == null ? '-' : `${Math.round(g.tc.initial / 1000)}+${Math.round(g.tc.increment / 1000)}`]);
  tags.push(['Termination', g.terminationText || PGN_TERMINATION[g.termination] || 'Normal']);
  if (g.annotator) tags.push(['Annotator', g.annotator]);

  const tokens = [];
  g.sans.forEach((san, i) => {
    if (i % 2 === 0) tokens.push(`${i / 2 + 1}.`);
    tokens.push(san);
    const c = g.clockLog?.[i];
    if (c != null) tokens.push(`{[%clk ${clk(c)}]}`);
  });
  tokens.push(g.result);

  const lines = [];
  let line = '';
  for (const t of tokens) {
    if (line.length + t.length + 1 > 79) { lines.push(line); line = t; }
    else line = line ? `${line} ${t}` : t;
  }
  if (line) lines.push(line);

  return `${tags.map(([k, v]) => `[${k} "${pgnEscape(v)}"]`).join('\n')}\n\n${lines.join('\n')}\n`;
}

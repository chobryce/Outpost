// End-to-end tests: boots the real server, signs in two players (dev login) and plays over WebSockets.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import { hotp, base32Decode } from '../server/auth/totp.js';

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-test-'));
let proc;

before(async () => {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: DATA, DEV_LOGIN: '1', PUBLIC_URL: BASE },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { if (String(d).includes('listening')) resolve(); });
    proc.on('exit', (c) => reject(new Error(`server exited ${c}`)));
  });
});

after(() => { proc?.kill(); fs.rmSync(DATA, { recursive: true, force: true }); });

async function http(method, url, { cookie, body, origin = BASE, raw, type } = {}) {
  const headers = { Origin: origin };
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = type || 'application/json';
  const res = await fetch(BASE + url, { method, headers, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined), redirect: 'manual' });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}

async function login(name) {
  const r = await http('POST', '/api/auth/dev', { body: { username: name } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie, name };
}

class Client {
  constructor(user) {
    this.user = user;
    this.msgs = [];
    this.waiters = [];
  }
  open(origin = BASE) {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { Cookie: this.user.cookie, Origin: origin } });
      this.ws.on('message', (d) => {
        const m = JSON.parse(d);
        this.msgs.push(m);
        for (const w of [...this.waiters]) if (w.pred(m)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(m); }
      });
      this.ws.on('open', resolve);
      this.ws.on('unexpected-response', (req, res) => reject(new Error(`ws ${res.statusCode}`)));
      this.ws.on('error', reject);
    });
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  wait(pred, ms = 3000) {
    const p = typeof pred === 'string' ? (m) => m.t === pred : pred;
    const found = this.msgs.find(p);
    if (found) { this.msgs.splice(this.msgs.indexOf(found), 1); return Promise.resolve(found); }
    return new Promise((resolve, reject) => {
      const w = { pred: (m) => { if (p(m)) { this.msgs.splice(this.msgs.indexOf(m), 1); return true; } return false; }, resolve };
      this.waiters.push(w);
      setTimeout(() => reject(new Error(`timeout waiting for ${pred.toString().slice(0, 80)} (${this.user.name})`)), ms);
    });
  }
  close() { this.ws.close(); }
}

let A, B, a, b;

test('sign in two players and connect', async () => {
  A = await login('alice');
  B = await login('bob');
  const me = await http('GET', '/api/me', { cookie: A.cookie });
  assert.equal(me.data.user.username, 'alice');
  a = new Client(A); b = new Client(B);
  await a.open(); await b.open();
  assert.equal((await a.wait('hello')).me.username, 'alice');
  await b.wait('hello');
});

test('security: cross-site POST and WebSocket are rejected', async () => {
  const r = await http('POST', '/api/me/profile', { cookie: A.cookie, body: { bio: 'x' }, origin: 'https://evil.example' });
  assert.equal(r.status, 403);
  await assert.rejects(new Client(A).open('https://evil.example'), /403/);
  const noAuth = await http('GET', '/api/friends');
  assert.equal(noAuth.status, 401);
});

let gameId, white, black;
const colorClient = () => [white === 'alice' ? a : b, white === 'alice' ? b : a];

test('quick pairing matches two seekers and fool\'s mate ends the game with rating changes', async () => {
  a.send({ t: 'seek', tc: '3+2', rated: true });
  b.send({ t: 'seek', tc: '3+2', rated: true });
  const [sa, sb] = await Promise.all([a.wait('gameStart'), b.wait('gameStart')]);
  assert.equal(sa.gameId, sb.gameId);
  gameId = sa.gameId;
  a.send({ t: 'join', gameId }); b.send({ t: 'join', gameId });
  const st = await a.wait('game');
  await b.wait('game');
  white = st.white.username; black = st.black.username;
  assert.equal(st.status, 'started');
  assert.equal(st.rated, true);
  const [W, Bk] = colorClient();

  W.send({ t: 'move', gameId, uci: 'f2f3', ply: 0 });
  await Bk.wait((m) => m.t === 'move' && m.gameId === gameId && m.ply === 1);
  // not your turn / illegal
  W.send({ t: 'move', gameId, uci: 'e2e4', ply: 1 });
  assert.equal((await W.wait('error')).code, 'turn');
  Bk.send({ t: 'move', gameId, uci: 'e7e4', ply: 1 });
  assert.equal((await Bk.wait('error')).code, 'illegal');

  Bk.send({ t: 'move', gameId, uci: 'e7e5', ply: 1 });
  const m2 = await W.wait((m) => m.t === 'move' && m.gameId === gameId && m.ply === 2);
  assert.equal(m2.clockRunning, true);
  W.send({ t: 'move', gameId, uci: 'g2g4', ply: 2 });
  await Bk.wait((m) => m.t === 'move' && m.gameId === gameId && m.ply === 3);
  Bk.send({ t: 'move', gameId, uci: 'd8h4', ply: 3 });
  const end = await W.wait('end');
  assert.equal(end.result, '0-1');
  assert.equal(end.termination, 'checkmate');
  assert.ok(end.diffs.b > 0 && end.diffs.w < 0, 'rating moved');
  assert.match(end.pgn, /Qh4#/);
  assert.match(end.pgn, /\[%clk /);
  assert.match(end.pgn, /\[Result "0-1"\]/);
  await Bk.wait('end');
});

test('chat after the game, then rematch swaps colours', async () => {
  const [W, Bk] = colorClient();
  W.send({ t: 'chat', gameId, text: '  gg <b>wp</b>\u0000 ' });
  const c = await Bk.wait('chat');
  assert.equal(c.line.text, 'gg <b>wp</b>');
  W.send({ t: 'rematch', gameId });
  assert.equal((await Bk.wait('rematch')).offer, 'w');
  Bk.send({ t: 'rematch', gameId });
  const [s1, s2] = await Promise.all([a.wait('gameStart'), b.wait('gameStart')]);
  assert.equal(s1.gameId, s2.gameId);
  a.send({ t: 'join', gameId: s1.gameId });
  const st = await a.wait('game');
  assert.equal(st.white.username, black, 'colours swapped');
  gameId = s1.gameId;
  [white, black] = [st.white.username, st.black.username];
});

test('draw offer is accepted', async () => {
  b.send({ t: 'join', gameId });
  await b.wait('game');
  const [W, Bk] = colorClient();
  W.send({ t: 'draw', gameId, action: 'offer' });
  assert.match((await W.wait('error')).message, /Make a move first/);
  W.send({ t: 'move', gameId, uci: 'e2e4', ply: 0 });
  await Bk.wait((m) => m.t === 'move' && m.gameId === gameId && m.ply === 1);
  Bk.send({ t: 'move', gameId, uci: 'e7e5', ply: 1 });
  await W.wait((m) => m.t === 'move' && m.gameId === gameId && m.ply === 2);
  W.send({ t: 'draw', gameId, action: 'offer' });
  assert.equal((await Bk.wait((m) => m.t === 'draw' && m.gameId === gameId)).offer, 'w');
  Bk.send({ t: 'draw', gameId, action: 'accept' });
  const end = await W.wait('end');
  assert.equal(end.result, '1/2-1/2');
  assert.equal(end.termination, 'agreement');
  await Bk.wait('end');
});

test('invite link: create, inspect, accept → game; abort before move 2', async () => {
  a.send({ t: 'challengeLink', tc: '10+5', color: 'white', rated: false });
  const ch = await a.wait('challenge');
  assert.equal(ch.c.kind, 'link');
  assert.ok(ch.c.url.endsWith(`/#/join/${ch.c.id}`));
  b.send({ t: 'challengeInfo', id: ch.c.id });
  assert.equal((await b.wait('challengeInfo')).c.from.username, 'alice');
  a.send({ t: 'acceptChallenge', id: ch.c.id });
  assert.match((await a.wait('error')).message, /your own challenge/);
  b.send({ t: 'acceptChallenge', id: ch.c.id });
  const s = await b.wait('gameStart');
  await a.wait('gameStart');
  b.send({ t: 'join', gameId: s.gameId });
  const st = await b.wait('game');
  assert.equal(st.white.username, 'alice');
  assert.equal(st.rated, false);
  b.send({ t: 'abort', gameId: s.gameId });
  const end = await b.wait('end');
  assert.equal(end.status, 'aborted');
});

test('direct challenge can be declined; seeking while in a game is refused', async () => {
  a.send({ t: 'challenge', to: 'bob', tc: '5+0', color: 'random' });
  const inc = await b.wait((m) => m.t === 'challenge' && m.c.kind === 'direct');
  await a.wait('challenge');
  b.send({ t: 'declineChallenge', id: inc.c.id });
  assert.equal((await a.wait((m) => m.t === 'challengeGone' && m.id === inc.c.id)).reason, 'declined');

  a.send({ t: 'challenge', to: 'bob', tc: 'unlimited', color: 'black' });
  const inc2 = await b.wait((m) => m.t === 'challenge' && m.c.kind === 'direct' && m.c.tc === 'unlimited');
  b.send({ t: 'acceptChallenge', id: inc2.c.id });
  const s = await a.wait('gameStart');
  await b.wait('gameStart');
  b.send({ t: 'seek', tc: '1+0' });
  assert.match((await b.wait('error')).message, /Finish your current game/);
  // resign at ply 0 becomes an abort; play two moves first
  a.send({ t: 'join', gameId: s.gameId }); b.send({ t: 'join', gameId: s.gameId });
  const st = await a.wait((m) => m.t === 'game' && m.id === s.gameId); await b.wait((m) => m.t === 'game' && m.id === s.gameId);
  assert.equal(st.black.username, 'alice');
  assert.equal(st.clocks, null);
  b.send({ t: 'move', gameId: s.gameId, uci: 'd2d4', ply: 0 });
  await a.wait((m) => m.t === 'move' && m.gameId === s.gameId && m.ply === 1);
  a.send({ t: 'move', gameId: s.gameId, uci: 'd7d5', ply: 1 });
  await b.wait((m) => m.t === 'move' && m.gameId === s.gameId && m.ply === 2);
  a.send({ t: 'resign', gameId: s.gameId });
  const end = await b.wait((m) => m.t === 'end' && m.gameId === s.gameId);
  assert.equal(end.result, '1-0');
  assert.equal(end.termination, 'resign');
});

test('REST: profile, games, PGN download, settings validation', async () => {
  const prof = await http('GET', '/api/users/alice');
  assert.equal(prof.status, 200);
  assert.ok(prof.data.games.length >= 2);
  assert.ok(prof.data.user.stats.l + prof.data.user.stats.w + prof.data.user.stats.d >= 3);
  const pgn = await http('GET', `/api/games/${prof.data.games[0].id}/pgn`);
  assert.match(String(pgn.data), /\[Event /);
  assert.match(pgn.headers.get('content-disposition'), /attachment/);

  const bad = await http('POST', '/api/me/settings', {
    cookie: A.cookie,
    body: { gameplay: { premove: false, autoQueen: 'sometimes' }, theme: { board: { light: { kind: 'image', image: 'https://evil.example/x.png' } }, pieces: { white: { kind: 'image' } } }, themeId: 'custom' },
  });
  assert.equal(bad.status, 200);
  assert.equal(bad.data.user.settings.gameplay.premove, false);
  assert.equal(bad.data.user.settings.gameplay.autoQueen, 'premove');
  assert.notEqual(bad.data.user.settings.theme.board.light.kind, 'image');
  assert.notEqual(bad.data.user.settings.theme.pieces.white.kind, 'image');

  const prof2 = await http('POST', '/api/me/profile', { cookie: A.cookie, body: { bio: 'Hello <script>', country: 'NO', displayName: 'Alice A.' } });
  assert.equal(prof2.data.user.bio, 'Hello <script>'); // stored as text; rendered with textContent
  const taken = await http('POST', '/api/me/profile', { cookie: A.cookie, body: { username: 'Bob' } });
  assert.equal(taken.status, 409);
});

test('uploads: only real images are accepted', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e000502027f7d4e8e0f0000000049454e44ae426082', 'hex');
  const ok = await http('PUT', '/api/me/avatar', { cookie: A.cookie, raw: png, body: '', type: 'image/png' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.match(ok.data.avatar, /^\/uploads\/.+\.png$/);
  const img = await fetch(BASE + ok.data.avatar);
  assert.equal(img.status, 200);
  const fake = await http('PUT', '/api/me/avatar', { cookie: A.cookie, raw: Buffer.from('<svg onload=alert(1)>'.padEnd(40)), body: '', type: 'image/png' });
  assert.equal(fake.status, 415);
});

test('board images: owner-only references in themes', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e000502027f7d4e8e0f0000000049454e44ae426082', 'hex');
  const up = await http('PUT', '/api/me/board-image', { cookie: B.cookie, raw: png, body: '', type: 'image/png' });
  assert.equal(up.status, 200);
  // alice tries to reference bob's upload: rejected (falls back to the default surface)
  const stolen = await http('POST', '/api/me/settings', { cookie: A.cookie, body: { theme: { board: { light: { kind: 'image', image: up.data.url, color: '#ffffff', color2: '#ffffff' } } }, themeId: 'custom' } });
  assert.notEqual(stolen.data.user.settings.theme.board.light.kind, 'image');
  const own = await http('POST', '/api/me/settings', { cookie: B.cookie, body: { theme: { board: { fullImage: up.data.url, fullImageChecker: 0.5 } }, themeId: 'custom' } });
  assert.equal(own.data.user.settings.theme.board.fullImage, up.data.url);
});

test('OAuth: Lichess redirect uses PKCE + state cookie; unconfigured Google bounces back with a message', async () => {
  const r = await fetch(`${BASE}/auth/lichess`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const loc = new URL(r.headers.get('location'));
  assert.equal(loc.origin + loc.pathname, 'https://lichess.org/oauth');
  assert.equal(loc.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(loc.searchParams.get('scope'), 'preference:read');
  assert.equal(loc.searchParams.get('redirect_uri'), `${BASE}/auth/lichess/callback`);
  assert.match(r.headers.get('set-cookie'), /op_oauth=.+HttpOnly/);
  // callback without the browser-bound cookie is refused
  const cb = await fetch(`${BASE}/auth/lichess/callback?code=x&state=${loc.searchParams.get('state')}`, { redirect: 'manual' });
  assert.match(cb.headers.get('location'), /#\/login\?error=/);
  const g = await fetch(`${BASE}/auth/google`, { redirect: 'manual' });
  assert.match(decodeURIComponent(g.headers.get('location')), /Google sign-in isn't set up/);
});

test('friends: request + accept', async () => {
  const r1 = await http('POST', '/api/friends/bob', { cookie: A.cookie });
  assert.equal(r1.data.state, 'requested');
  const fr = await b.wait('friendRequest');
  assert.equal(fr.from.username, 'alice');
  const r2 = await http('POST', '/api/friends/alice', { cookie: B.cookie });
  assert.equal(r2.data.state, 'friends');
  const list = await http('GET', '/api/friends', { cookie: A.cookie });
  assert.equal(list.data.friends[0].username, 'bob');
  assert.equal(list.data.friends[0].online, true);
});

test('two-factor: enable, then a new sign-in needs the code', async () => {
  const setup = await http('POST', '/api/2fa/setup', { cookie: B.cookie });
  assert.match(setup.data.uri, /^otpauth:\/\/totp\//);
  assert.match(setup.data.qr, /^data:image\/png;base64,/);
  const code = () => hotp(base32Decode(setup.data.secret), Math.floor(Date.now() / 30000));
  const wrong = await http('POST', '/api/2fa/enable', { cookie: B.cookie, body: { code: '000000' } });
  assert.equal(wrong.status, 400);
  const en = await http('POST', '/api/2fa/enable', { cookie: B.cookie, body: { code: code() } });
  assert.equal(en.status, 200, JSON.stringify(en.data));
  assert.equal(en.data.backupCodes.length, 10);

  const B2 = await login('bob');
  const me = await http('GET', '/api/me', { cookie: B2.cookie });
  assert.equal(me.data.mfaRequired, true);
  await assert.rejects(new Client(B2).open(), /401/);
  const blocked = await http('GET', '/api/friends', { cookie: B2.cookie });
  assert.equal(blocked.status, 401);
  // Same TOTP step was already used to enable → replay must fail; a backup code works.
  const replay = await http('POST', '/api/2fa/verify', { cookie: B2.cookie, body: { code: code() } });
  assert.equal(replay.status, 400);
  const ok = await http('POST', '/api/2fa/verify', { cookie: B2.cookie, body: { code: en.data.backupCodes[0] } });
  assert.equal(ok.status, 200);
  const me2 = await http('GET', '/api/me', { cookie: B2.cookie });
  assert.equal(me2.data.user.username, 'bob');
  assert.equal(me2.data.user.backupCodesLeft, 9);
  const reuse = await http('POST', '/api/2fa/verify', { cookie: (await login('bob')).cookie, body: { code: en.data.backupCodes[0] } });
  assert.equal(reuse.status, 400, 'backup codes are single-use');
});

test('clean up sockets', () => { a.close(); b.close(); });

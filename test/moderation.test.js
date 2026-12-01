// Ranks, titles, moderation and appeals, end to end. 'boss' is the owner via OWNER_DEV_NAMES (dev-only switch).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'outpost-test-'));
let proc;

before(async () => {
  proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/index.js'], {
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: DATA, DEV_LOGIN: '1', PUBLIC_URL: BASE, OWNER_DEV_NAMES: 'boss' },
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


const U = {};
const me = async (who) => (await http('GET', '/api/me', { cookie: U[who].cookie })).data;
const mod = (who, path, body) => http(body === undefined ? 'GET' : 'POST', `/api/mod/${path}`, { cookie: U[who].cookie, body });

test('the owner gets the Owner badge; nobody else does', async () => {
  for (const n of ['boss', 'carl', 'dave', 'eve', 'frank']) U[n] = await login(n);
  const b = await me('boss');
  assert.deepEqual(b.user.ranks, ['owner']);
  assert.equal(b.user.modLevel, 3);
  assert.deepEqual((await me('carl')).user.ranks, []);
  assert.equal((await mod('carl', 'users/eve')).status, 403);
  assert.equal((await mod('carl', 'users/eve/edit', { title: 'GM' })).status, 403);
});

test('owner edits ratings, titles (with rating floors), ranks and join dates', async () => {
  let r = await mod('boss', 'users/carl/edit', { title: 'GM' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /2500\+/);
  r = await mod('boss', 'users/boss/edit', { ratings: { blitz: 2650 }, title: 'gm', role: 'cool', joined: '2019-03-07' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.title, 'GM');
  assert.deepEqual(r.data.user.ranks, ['owner', 'cool']);
  const prof = (await http('GET', '/api/users/boss')).data.user;
  assert.equal(prof.ratings.blitz.r, 2650);
  assert.equal(new Date(prof.createdAt).toISOString().slice(0, 10), '2019-03-07');
  assert.equal((await mod('boss', 'users/carl/edit', { title: 'GOAT' })).status, 200);
  assert.equal((await mod('boss', 'users/carl/edit', { joined: '2023-02-30' })).status, 400);
  assert.equal((await mod('boss', 'users/carl/edit', { joined: '2999-01-01' })).status, 400);
  assert.equal((await mod('boss', 'users/carl/edit', { ratings: { bullet: 99999 } })).status, 400);
  assert.equal((await mod('boss', 'users/carl/edit', { role: 'owner' })).status, 400);
  assert.equal((await mod('boss', 'users/carl/edit', { role: 'helper' })).status, 200);
  assert.equal((await mod('boss', 'users/dave/edit', { role: 'admin' })).status, 200);
  const log = (await mod('boss', 'users/boss')).data.log;
  assert.equal(log[0].action, 'edit');
});

test('helpers mute briefly, admins ban, nobody acts on equal or higher ranks', async () => {
  assert.equal((await mod('carl', 'users/eve/mute', { minutes: 10080 })).status, 400); // not offered to helpers
  assert.equal((await mod('carl', 'users/eve/mute', { until: Date.now() + 3 * 86400_000 })).status, 403);
  assert.equal((await mod('carl', 'users/eve/ban', { minutes: 60, category: 'abuse' })).status, 403);
  assert.equal((await mod('carl', 'users/dave/mute', { minutes: 10 })).status, 403);
  assert.equal((await mod('dave', 'users/boss/ban', { minutes: 60, category: 'abuse' })).status, 403);
  assert.equal((await mod('boss', 'users/boss/warn', { reason: 'self' })).status, 403);
  const r = await mod('carl', 'users/eve/mute', { minutes: 10, reason: 'spamming chat' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.muted && !r.data.muted.permanent);
});

test('muted players cannot chat; warnings arrive live and can be acknowledged', async () => {
  const e = new Client(U.eve); const f = new Client(U.frank);
  await e.open(); await f.open();
  await e.wait('hello'); await f.wait('hello');
  e.send({ t: 'seek', tc: '5+0', rated: false });
  f.send({ t: 'seek', tc: '5+0', rated: false });
  const [ge] = await Promise.all([e.wait('gameStart'), f.wait('gameStart')]);
  e.send({ t: 'join', gameId: ge.gameId }); f.send({ t: 'join', gameId: ge.gameId });
  await e.wait((m) => m.t === 'game'); await f.wait((m) => m.t === 'game');
  e.send({ t: 'chat', gameId: ge.gameId, text: 'hello' });
  assert.equal((await e.wait('error')).code, 'muted');
  f.send({ t: 'chat', gameId: ge.gameId, text: 'gl' });
  const line = (await e.wait('chat')).line;
  assert.equal(line.u, 'frank');
  assert.deepEqual(line.ranks, []);

  await mod('boss', 'users/frank/warn', { reason: 'be nice' });
  assert.equal((await f.wait('warning')).warning.reason, 'be nice');
  assert.equal((await me('frank')).user.warnings.length, 1);
  await http('POST', '/api/me/warnings/ack', { cookie: U.frank.cookie });
  assert.equal((await me('frank')).user.warnings.length, 0);

  // Ban mid-game: the game ends, the socket gets the notice and an appeal pass, sessions die.
  const r = await mod('dave', 'users/eve/ban', { minutes: 60, category: 'fairplay', reason: 'engine use' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const notice = await e.wait('banned');
  assert.match(notice.message, /fair play/);
  assert.ok(notice.appeal);
  assert.equal((await f.wait('end')).gameId, ge.gameId);
  assert.equal((await http('GET', '/api/me', { cookie: U.eve.cookie })).status, 401);
  const pub = (await http('GET', '/api/users/eve')).data.user;
  assert.match(pub.banned.notice, /fair play/);
  assert.equal(JSON.stringify(pub).includes('engine use'), false); // staff note stays private
  f.close(); e.close();
  U.pass = notice.appeal;
});

test('banned players appeal through a pass; automated review shortens a first offence', async () => {
  const relog = await http('POST', '/api/auth/dev', { body: { username: 'eve' } });
  assert.match(relog.data.redirect, /^\/#\/appeal\/.+/);
  assert.equal(relog.headers.getSetCookie().length, 0); // no session for banned players
  const pass = relog.data.redirect.split('/').pop();
  let st = (await http('GET', `/api/appeal/pass/${pass}`)).data;
  assert.equal(st.punishment.category, 'Fair play (cheating)');
  assert.equal(st.canAppeal, true);
  const sent = await http('POST', `/api/appeal/pass/${pass}`, { body: { message: 'I was using a book for the opening, not an engine. Sorry about the confusion.' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.data));
  assert.equal((await http('POST', `/api/appeal/pass/${pass}`, { body: { message: 'again please, again please' } })).status, 409);
  assert.equal((await http('GET', '/api/appeal/pass/nope')).status, 404);

  assert.equal((await mod('carl', 'appeals')).data.appeals.length, 0); // helpers don't see ban appeals
  const list = (await mod('dave', 'appeals')).data.appeals;
  assert.equal(list.length, 1);
  const before = (await mod('boss', 'users/eve')).data.banned.until;
  const auto = await mod('dave', `appeals/${list[0].id}/auto`, {});
  assert.equal(auto.status, 200, JSON.stringify(auto.data));
  assert.equal(auto.data.result.status, 'reduced');
  const after = (await mod('boss', 'users/eve')).data.banned.until;
  assert.ok(after < before - 20 * 60_000, `${after} vs ${before}`);
  st = (await http('GET', `/api/appeal/pass/${pass}`)).data;
  assert.equal(st.appeal.status, 'reduced');
  assert.equal(st.appeal.auto, true);
  assert.equal(st.canAppeal, false); // one appeal a day, so it can't be halved again and again
  assert.ok(st.retryIn > 23 * 3600_000);
  assert.equal((await http('POST', `/api/appeal/pass/${pass}`, { body: { message: 'please halve it again, thanks so much' } })).status, 409);
});

test('permanent punishments go back to a person; staff can accept', async () => {
  await mod('boss', 'users/frank/mute', { minutes: null, reason: 'forever' });
  const r = await http('POST', '/api/me/appeal', { cookie: U.frank.cookie, body: { message: 'I promise to keep chat friendly from now on, please unmute.' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const id = (await mod('carl', 'appeals')).data.appeals[0].id; // helpers handle mute appeals
  const auto = await mod('carl', `appeals/${id}/auto`, {});
  assert.equal(auto.data.result.escalated, true);
  const open = (await mod('carl', 'appeals')).data.appeals[0];
  assert.equal(open.escalated, true);
  const ok = await mod('carl', `appeals/${id}/decide`, { decision: 'accept', reply: 'Fair enough.' });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await me('frank')).user.mutedUntil, 0);
  const mine = (await http('GET', '/api/me/appeal', { cookie: U.frank.cookie })).data;
  assert.equal(mine.appeal.status, 'accepted');
  assert.equal(mine.appeal.reply, 'Fair enough.');
});

test('custom end dates; unban; the owner cannot be banned', async () => {
  const until = new Date(Date.now() + 3 * 86400_000).toISOString();
  let r = await mod('boss', 'users/frank/ban', { until, category: 'spam' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(Math.abs(r.data.banned.until - Date.parse(until)) < 1000);
  assert.equal((await mod('boss', 'users/frank/ban', { until: '2001-01-01', category: 'spam' })).status, 400);
  assert.equal((await mod('boss', 'users/frank/ban', { minutes: 60 })).status, 400); // category required
  assert.equal((await mod('boss', 'users/frank/unban', {})).status, 400); // a reason is required
  r = await mod('boss', 'users/frank/unban', { reason: 'mistake', note: 'wrong player, sorry' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.banned, null);
  U.frank = await login('frank'); // the ban ended frank's sessions; the unban lets him back in
  const inbox = (await http('GET', '/api/me/notices', { cookie: U.frank.cookie })).data.notices;
  assert.equal(inbox[0].kind, 'unban');
  assert.match(inbox[0].body, /Issued by mistake.*wrong player, sorry/);
  assert.equal((await mod('dave', 'users/boss/mute', { minutes: 10 })).status, 403);
});

test('the owner account is locked: staff can only see that it is protected', async () => {
  const st = await mod('dave', 'users/boss');
  assert.equal(st.status, 200);
  assert.equal(st.data.locked, true);
  assert.equal(st.data.log, undefined);
  for (const [path, body] of [['warn', { reason: 'x' }], ['mute', { minutes: 10 }], ['ban', { minutes: 60, category: 'abuse' }], ['edit', { title: 'CM' }], ['unban', { reason: 'other' }]]) {
    const r = await mod('dave', `users/boss/${path}`, body);
    assert.equal(r.status, 403, path);
    assert.match(r.data.error, /owner's account/);
  }
  // staff can message the owner instead
  assert.equal((await http('POST', '/api/staff/message-owner', { cookie: U.dave.cookie, body: { text: 'Your bio has a typo' } })).status, 200);
  const n = (await http('GET', '/api/me/notices', { cookie: U.boss.cookie })).data.notices;
  assert.equal(n[0].kind, 'staff-message');
  assert.equal((await me('boss')).user.unreadNotices >= 1, true);
  await http('POST', '/api/me/notices/read', { cookie: U.boss.cookie });
  assert.equal((await me('boss')).user.unreadNotices, 0);
});

test('anyone can report anyone; reports reach staff who outrank the player', async () => {
  const report = (who, target, body) => http('POST', `/api/reports/${target}`, { cookie: U[who].cookie, body });
  assert.equal((await report('frank', 'frank', { category: 'abuse', details: 'reporting myself here' })).status, 400);
  assert.equal((await report('frank', 'carl', { category: 'nope', details: 'bad category here' })).status, 400);
  assert.equal((await report('frank', 'carl', { category: 'abuse', details: 'short' })).status, 400);
  assert.equal((await report('frank', 'carl', { category: 'abuse', details: 'helper was rude in chat to me' })).status, 200);
  assert.equal((await report('frank', 'carl', { category: 'abuse', details: 'helper was rude in chat again' })).status, 409);
  assert.equal((await report('carl', 'boss', { category: 'other', details: 'the owner is too powerful' })).status, 200);
  assert.equal((await report('dave', 'frank', { category: 'spam', details: 'spamming links in chat' })).status, 200);

  const seen = async (who) => (await http('GET', '/api/staff/reports', { cookie: U[who].cookie })).data.reports.map((r) => r.user.username).sort();
  assert.deepEqual(await seen('carl'), ['frank']);          // helper: regular players only
  assert.deepEqual(await seen('dave'), ['carl', 'frank']);  // admin: helpers too, never the owner
  assert.deepEqual(await seen('boss'), ['boss', 'carl', 'frank']); // the owner sees everything, reports about themselves included
  assert.equal((await http('GET', '/api/staff/reports', { cookie: U.frank.cookie })).status, 403);
  assert.deepEqual((await me('dave')).user.staffCounts, { reports: 2, appeals: 0, requests: 0 });

  const r = (await http('GET', '/api/staff/reports', { cookie: U.dave.cookie })).data.reports.find((x) => x.user.username === 'carl');
  assert.equal((await http('POST', `/api/staff/reports/${r.id}/resolve`, { cookie: U.carl.cookie, body: { outcome: 'actioned' } })).status, 403);
  const done = await http('POST', `/api/staff/reports/${r.id}/resolve`, { cookie: U.dave.cookie, body: { outcome: 'actioned', note: 'spoke to them' } });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const n = (await http('GET', '/api/me/notices', { cookie: U.frank.cookie })).data.notices[0];
  assert.equal(n.kind, 'report');
  assert.match(n.body, /took action.*spoke to them/);
});

test('helpers ask an admin to approve unbans unless they were given the permission', async () => {
  await mod('boss', 'users/frank/ban', { minutes: 1440, category: 'spam' });
  assert.equal((await mod('carl', 'users/frank/unban', { reason: 'mistake' })).status, 403);
  let r = await mod('carl', 'users/frank/unban-request', { reason: 'evidence', note: 'screenshots were faked' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await mod('carl', 'users/frank/unban-request', { reason: 'evidence' })).status, 409);
  assert.equal((await http('GET', '/api/staff/requests', { cookie: U.carl.cookie })).status, 403);
  const q = (await http('GET', '/api/staff/requests', { cookie: U.dave.cookie })).data.requests;
  assert.equal(q.length, 1);
  assert.equal(q[0].requester.username, 'carl');
  r = await http('POST', `/api/staff/requests/${q[0].id}/decide`, { cookie: U.dave.cookie, body: { decision: 'approve', reply: 'agreed' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await mod('boss', 'users/frank')).data.banned, null);
  assert.match((await http('GET', '/api/me/notices', { cookie: U.carl.cookie })).data.notices[0].title, /approved/);

  // With the permission, the helper unbans directly.
  assert.equal((await mod('carl', 'users/eve/perm', { perm: 'unban', on: true })).status, 403); // not an admin
  r = await mod('dave', 'users/carl/perm', { perm: 'unban', on: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.user.perms, ['unban']);
  await mod('boss', 'users/frank/ban', { minutes: 60, category: 'spam' });
  assert.equal((await mod('carl', 'users/frank/unban', { reason: 'pardon' })).status, 200);
  U.frank = await login('frank');
  assert.equal((await mod('carl', 'users/frank/ban', { minutes: 60, category: 'spam' })).status, 403); // still can't ban
});

test('player search: any part of a name, any capitals, near-misses too', async () => {
  for (const n of ['BryceCho', 'bryceho_fan', 'xXbryceXx', 'Brice']) await login(n);
  const find = async (q) => (await http('GET', `/api/players?q=${encodeURIComponent(q)}`, { cookie: U.carl.cookie })).data.users.map((u) => u.username);
  assert.deepEqual(await find('BRYCECHO'), ['BryceCho']);                                     // capitals ignored, exact first
  const bryce = await find('bryce');
  assert.deepEqual(bryce.slice(0, 3).sort(), ['BryceCho', 'bryceho_fan', 'xXbryceXx'].sort()); // every name containing it
  assert.ok(bryce.indexOf('xXbryceXx') > bryce.indexOf('BryceCho'));                          // starts-with ranks above contains
  assert.ok((await find('bryceho')).includes('BryceCho'));                                    // missing letter still finds BryceCho
  assert.ok((await find('brycecjo')).includes('BryceCho'));                                   // one wrong letter
  assert.deepEqual(await find('zzzzqq'), []);
  assert.equal((await http('GET', '/api/players?q=bryce')).status, 401);
  assert.equal((await http('GET', '/api/search?q=bry', { cookie: U.carl.cookie })).data.users.length > 0, true);
});

test('the owner can set games played, which clears the provisional mark', async () => {
  const r = await mod('boss', 'users/boss/edit', { games: { blitz: 42 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.ratings.blitz.n, 42);
  assert.equal(r.data.user.ratings.blitz.r, 2650); // rating untouched
  assert.equal((await mod('boss', 'users/carl/edit', { games: { bullet: -1 } })).status, 400);
  assert.equal((await mod('dave', 'users/carl/edit', { games: { bullet: 50 } })).status, 403); // admins can't
});

test('the owner can set the overall won / lost / drawn record', async () => {
  const r = await mod('boss', 'users/boss/edit', { stats: { w: 900, l: 300, d: 121 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.user.stats, { w: 900, l: 300, d: 121 });
  assert.deepEqual((await http('GET', '/api/users/boss')).data.user.stats, { w: 900, l: 300, d: 121 });
  assert.equal((await mod('boss', 'users/boss/edit', { stats: { w: 1.5 } })).status, 400);
  assert.equal((await mod('dave', 'users/carl/edit', { stats: { w: 5 } })).status, 403);
});

test('new players pick their level once; ratings then follow Glicko-2', async () => {
  const nu = await login('newbie');
  const meNew = (await http('GET', '/api/me', { cookie: nu.cookie })).data.user;
  assert.equal(meNew.canPickLevel, true);
  assert.equal((await http('POST', '/api/me/level', { cookie: nu.cookie, body: { level: 'grandmaster' } })).status, 400);
  const r = await http('POST', '/api/me/level', { cookie: nu.cookie, body: { level: 'beginner' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.user.canPickLevel, false);
  const prof = (await http('GET', '/api/users/newbie')).data.user;
  assert.equal(prof.ratings.blitz.r, 800);
  assert.equal(prof.ratings.blitz.p, true); // still provisional until games settle it
  assert.equal((await http('POST', '/api/me/level', { cookie: nu.cookie, body: { level: 'expert' } })).status, 409);
  // The owner's games-played edit settles a rating (no "?").
  await mod('boss', 'users/newbie/edit', { games: { blitz: 12 } });
  assert.equal((await http('GET', '/api/users/newbie')).data.user.ratings.blitz.p, false);
});

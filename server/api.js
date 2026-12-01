import express from 'express';
import QRCode from 'qrcode';
import { config } from './config.js';
import { get, all, run } from './db.js';
import { HttpError, rateLimiter, sha256, safeJson } from './util.js';
import { auth, requireUser, destroySession, completeMfa, signIn } from './auth/index.js';
import { generateSecret, verifyTotp, otpauthUri, generateBackupCodes, normalizeBackupCode } from './auth/totp.js';
import {
  getUserById, getUserByUsername, privateUser, userCard, updateProfile, updateSettings, setAvatar, findIdentity,
  createUser, linkIdentity, unlinkIdentity, identitiesOf, relationBetween, friendRequest, removeFriend, block, unblock,
  friendLists, deleteUser,
} from './users.js';
import { saveUpload, deleteUpload, importRemoteAvatar } from './uploads.js';
import {
  modStatus, editUser, warnUser, muteUser, unmuteUser, banUser, unbanUser, ackWarnings, publicStatus,
  requestUnban, listRequests, decideRequest, setPerm, messageOwner,
} from './moderation.js';
import { createReport, listReports, resolveReport } from './reports.js';
import { staffCounts } from './staff.js';
import { listNotices, markNoticesRead } from './notices.js';
import { isBanned, isMuted, searchUsers, pickLevel } from './users.js';
import { createAppealPass, userFromPass, appealState, submitAppeal, listAppeals, decideAppeal, autoReview } from './appeals.js';
import { chesscomProfile } from './importers.js';
import { LIMITS, QUICK_PAIRS } from '../public/js/shared/constants.js';
import { themeImages } from '../public/js/shared/themes.js';

/** Same-origin check for state-changing requests (CSRF defence on top of SameSite cookies). */
export function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (origin === config.origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

const wrap = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error('[api]', req.method, req.path, e);
    if (!res.headersSent) res.status(status).json({ error: status >= 500 ? 'Server error — please try again.' : e.message });
  }
};

function recentGames(userId, limit = 20, before = Date.now()) {
  const rows = all(
    `SELECT * FROM games WHERE (white_id = ? OR black_id = ?) AND status = 'ended' AND created_at < ?
     ORDER BY created_at DESC LIMIT ?`,
    userId, userId, before, limit,
  );
  const cache = new Map();
  const card = (id) => {
    if (!cache.has(id)) cache.set(id, userCard(getUserById(id)));
    return cache.get(id);
  };
  return rows.map((r) => ({
    id: r.id,
    white: { ...card(r.white_id), rating: r.white_rating, diff: r.white_diff },
    black: { ...card(r.black_id), rating: r.black_rating, diff: r.black_diff },
    result: r.result, winner: r.winner, termination: r.termination, speed: r.speed, rated: Boolean(r.rated),
    tc: { initial: r.initial, increment: r.increment }, plies: r.moves ? r.moves.split(' ').length : 0,
    createdAt: r.created_at, you: r.white_id === userId ? 'w' : 'b',
  }));
}

export function apiRouter(hub) {
  const r = express.Router();
  r.use(express.json({ limit: '64kb' }));
  r.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Cross-site request blocked.' });
    next();
  });

  const twoFaLimiter = rateLimiter({ windowMs: 5 * 60_000, max: 8 });
  const importLimiter = rateLimiter({ windowMs: 60_000, max: 10 });
  const uploadLimiter = rateLimiter({ windowMs: 60_000, max: 12 });

  // ---- public --------------------------------------------------------------------------------

  r.get('/config', wrap(() => ({
    siteName: config.siteName, providers: config.providers, quickPairs: QUICK_PAIRS, publicUrl: config.publicUrl,
  })));

  r.get('/me', wrap((req) => {
    const a = auth(req);
    if (!a) throw new HttpError(401, 'Not signed in.');
    if (!a.session.mfa_ok) return { mfaRequired: true, username: a.user.username };
    return { user: { ...privateUser(a.user), staffCounts: staffCounts(a.user) }, ...hub.stats(), game: hub.playing(a.user.id) };
  }));

  r.post('/logout', wrap((req, res) => { destroySession(req, res); return { ok: true }; }));

  if (config.devLogin) {
    // Local testing only (DEV_LOGIN=1): lets you open two browsers as two players.
    r.post('/auth/dev', wrap((req, res) => {
      const name = String(req.body?.username || '').trim();
      if (!/^[A-Za-z0-9_-]{3,20}$/.test(name)) throw new HttpError(400, 'Pick a 3–20 character name.');
      const ident = findIdentity('dev', name.toLowerCase());
      let user = ident && getUserById(ident.user_id);
      if (isBanned(user)) return { ok: true, redirect: `/#/appeal/${createAppealPass(user.id)}` };
      let isNew = false;
      if (!user) {
        user = createUser({ usernameHint: name });
        linkIdentity(user.id, 'dev', name.toLowerCase(), name);
        isNew = true;
      }
      return { ok: true, redirect: signIn(req, res, user, 'dev', isNew) };
    }));
  }

  r.get('/users/:username', wrap((req) => {
    const u = getUserByUsername(req.params.username);
    if (!u) throw new HttpError(404, 'No such player.');
    const me = auth(req);
    const linked = identitiesOf(u.id).filter((i) => i.provider === 'lichess' || i.provider === 'chesscom').map((i) => ({ provider: i.provider, handle: i.handle }));
    return {
      user: {
        ...userCard(u), bio: u.bio, location: u.location, createdAt: u.created_at, lastSeen: u.last_seen,
        online: hub.isOnline(u.id), playing: hub.playing(u.id), stats: u.stats, linked, ...publicStatus(u),
      },
      relation: me?.session.mfa_ok ? relationBetween(me.user.id, u.id) : null,
      games: recentGames(u.id, 20),
    };
  }));

  r.get('/users/:username/games', wrap((req) => {
    const u = getUserByUsername(req.params.username);
    if (!u) throw new HttpError(404, 'No such player.');
    const before = Number(req.query.before) || Date.now();
    return { games: recentGames(u.id, 20, before) };
  }));

  // Player search: any part of a name, capitals ignored, near-misses included.
  const searchLimiter = rateLimiter({ windowMs: 60_000, max: 120 });
  const searchCards = (req, limit) => {
    const me = requireUser(req);
    if (!searchLimiter.hit(me.id)) throw new HttpError(429, 'Searching too fast. Slow down a little.');
    return searchUsers(req.query.q, limit).map((u) => userCard(u, { online: hub.isOnline(u.id), ...(isBanned(u) ? { banned: true } : {}) }));
  };
  r.get('/search', wrap((req) => ({ users: searchCards(req, 8) })));
  r.get('/players', wrap((req) => ({ users: searchCards(req, 40) })));

  r.get('/games/:id', wrap((req) => {
    const id = String(req.params.id);
    const live = hub.games.get(id);
    if (live) return { game: { ...hub.state(live, null), chat: [] } };
    const row = get('SELECT * FROM games WHERE id = ?', id);
    if (!row) throw new HttpError(404, 'Game not found.');
    return { game: hub.stateFromRow(row, null) };
  }));

  r.get('/games/:id/pgn', wrap((req, res) => {
    const id = String(req.params.id);
    const live = hub.games.get(id);
    let pgn;
    if (live) pgn = hub.pgnFor(live);
    else {
      const row = get('SELECT * FROM games WHERE id = ?', id);
      if (!row) throw new HttpError(404, 'Game not found.');
      pgn = hub.stateFromRow(row, null).pgn || '';
    }
    res.setHeader('Content-Type', 'application/x-chess-pgn; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${config.siteName.toLowerCase()}-${id}.pgn"`);
    res.send(pgn);
  }));

  // ---- two-factor ----------------------------------------------------------------------------

  r.post('/2fa/verify', wrap((req) => {
    const a = auth(req);
    if (!a) throw new HttpError(401, 'Sign in again.');
    if (a.session.mfa_ok) return { ok: true };
    if (!twoFaLimiter.hit(`v:${a.user.id}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
    if (!checkSecondFactor(a.user, req.body?.code)) throw new HttpError(400, "That code didn't work.");
    completeMfa(a.session.id);
    return { ok: true };
  }));

  r.post('/2fa/setup', wrap(async (req) => {
    const u = requireUser(req);
    if (u.totp_enabled) throw new HttpError(400, 'Two-factor is already on.');
    const secret = generateSecret();
    run('UPDATE users SET totp_pending = ? WHERE id = ?', secret, u.id);
    const uri = otpauthUri({ secret, account: u.username, issuer: config.siteName });
    const qr = await QRCode.toDataURL(uri, { margin: 1, width: 240, color: { dark: '#111111', light: '#ffffff' } });
    return { secret, uri, qr };
  }));

  r.post('/2fa/enable', wrap((req) => {
    const u = requireUser(req);
    if (!twoFaLimiter.hit(`e:${u.id}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
    if (!u.totp_pending) throw new HttpError(400, 'Start setup first.');
    const counter = verifyTotp(u.totp_pending, req.body?.code, 0);
    if (counter == null) throw new HttpError(400, "That code didn't match. Check your phone's clock and try the newest code.");
    const { codes, hashes } = generateBackupCodes();
    run('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_enabled = 1, totp_last = ?, backup_codes = ? WHERE id = ?', counter, JSON.stringify(hashes), u.id);
    // Sign out every other device: they authenticated without the second factor.
    const a = auth(req);
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', u.id, a.session.id);
    return { ok: true, backupCodes: codes };
  }));

  r.post('/2fa/disable', wrap((req) => {
    const u = requireUser(req);
    if (!twoFaLimiter.hit(`d:${u.id}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
    if (!u.totp_enabled) return { ok: true };
    if (!checkSecondFactor(u, req.body?.code)) throw new HttpError(400, "That code didn't work.");
    run("UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_pending = NULL, backup_codes = '[]' WHERE id = ?", u.id);
    return { ok: true };
  }));

  r.post('/2fa/backup-codes', wrap((req) => {
    const u = requireUser(req);
    if (!twoFaLimiter.hit(`b:${u.id}`)) throw new HttpError(429, 'Too many attempts. Wait a few minutes.');
    if (!u.totp_enabled) throw new HttpError(400, 'Turn on two-factor first.');
    if (!checkSecondFactor(getUserById(u.id), req.body?.code, { allowBackup: false })) throw new HttpError(400, "That code didn't work.");
    const { codes, hashes } = generateBackupCodes();
    run('UPDATE users SET backup_codes = ? WHERE id = ?', JSON.stringify(hashes), u.id);
    return { backupCodes: codes };
  }));

  // ---- account & profile ----------------------------------------------------------------------

  r.post('/me/profile', wrap((req) => {
    const u = requireUser(req);
    const b = req.body || {};
    return { user: privateUser(updateProfile(u, { username: b.username, displayName: b.displayName, bio: b.bio, location: b.location, country: b.country })) };
  }));

  r.post('/me/settings', wrap((req) => {
    const u = requireUser(req);
    const { user, removedImages } = updateSettings(u, req.body || {});
    for (const url of removedImages) deleteUpload(url, u.id);
    return { user: privateUser(user) };
  }));

  const rawImage = (limit) => express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit });

  r.put('/me/avatar', rawImage(LIMITS.avatarBytes), wrap((req) => {
    const u = requireUser(req);
    if (!uploadLimiter.hit(u.id)) throw new HttpError(429, 'Too many uploads. Wait a minute.');
    const url = saveUpload(u.id, req.body, LIMITS.avatarBytes);
    setAvatar(u.id, url);
    if (u.avatar) deleteUpload(u.avatar, u.id);
    return { avatar: url };
  }));

  r.delete('/me/avatar', wrap((req) => {
    const u = requireUser(req);
    setAvatar(u.id, '');
    if (u.avatar) deleteUpload(u.avatar, u.id);
    return { avatar: '' };
  }));

  r.put('/me/board-image', rawImage(LIMITS.boardImageBytes), wrap((req) => {
    const u = requireUser(req);
    if (!uploadLimiter.hit(u.id)) throw new HttpError(429, 'Too many uploads. Wait a minute.');
    return { url: saveUpload(u.id, req.body, LIMITS.boardImageBytes) };
  }));

  r.delete('/me/identities/:provider', wrap((req) => {
    const u = requireUser(req);
    unlinkIdentity(u.id, req.params.provider);
    return { user: privateUser(getUserById(u.id)) };
  }));

  r.get('/me/sessions', wrap((req) => {
    const u = requireUser(req);
    const current = auth(req).session.id;
    return {
      sessions: all('SELECT id, provider, user_agent, created_at, last_used FROM sessions WHERE user_id = ? AND mfa_ok = 1 ORDER BY last_used DESC', u.id)
        .map((s) => ({ id: s.id.slice(0, 16), provider: s.provider, userAgent: s.user_agent, createdAt: s.created_at, lastUsed: s.last_used, current: s.id === current })),
    };
  }));

  r.delete('/me/sessions/:id', wrap((req) => {
    const u = requireUser(req);
    run('DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 16) = ?', u.id, String(req.params.id).slice(0, 16));
    return { ok: true };
  }));

  r.post('/me/sessions/revoke-others', wrap((req) => {
    const u = requireUser(req);
    run('DELETE FROM sessions WHERE user_id = ? AND id != ?', u.id, auth(req).session.id);
    return { ok: true };
  }));

  r.delete('/me', wrap((req, res) => {
    const u = requireUser(req);
    if (String(req.body?.confirm || '').toLowerCase() !== u.username.toLowerCase()) throw new HttpError(400, 'Type your username to confirm.');
    if (hub.playing(u.id)) throw new HttpError(400, 'Finish or resign your current game first.');
    for (const url of [u.avatar, ...themeImages(u.settings.theme)]) if (url) deleteUpload(url, u.id);
    destroySession(req, res);
    deleteUser(u.id);
    return { ok: true };
  }));

  // ---- import ---------------------------------------------------------------------------------

  r.post('/import/chesscom/preview', wrap(async (req) => {
    const u = requireUser(req);
    if (!importLimiter.hit(u.id)) throw new HttpError(429, 'Slow down a little.');
    const prof = await chesscomProfile(req.body?.username);
    const taken = getUserByUsername(prof.username);
    return { profile: prof, usernameFree: !taken || taken.id === u.id };
  }));

  r.post('/import/chesscom/apply', wrap(async (req) => {
    let u = requireUser(req);
    if (!importLimiter.hit(u.id)) throw new HttpError(429, 'Slow down a little.');
    const f = req.body?.fields || {};
    const prof = await chesscomProfile(req.body?.username); // re-fetch: never trust client-supplied profile data
    const patch = {};
    if (f.username) patch.username = prof.username;
    if (f.country && prof.country) patch.country = prof.country;
    if (f.displayName && prof.name) patch.displayName = prof.name;
    if (f.location && prof.location) patch.location = prof.location;
    if (Object.keys(patch).length) u = updateProfile(u, patch);
    if (f.avatar && prof.avatar) {
      const url = await importRemoteAvatar(u.id, prof.avatar);
      if (!url) throw new HttpError(502, "Couldn't download the chess.com avatar.");
      setAvatar(u.id, url);
      if (u.avatar) deleteUpload(u.avatar, u.id);
    }
    return { user: privateUser(getUserById(u.id)) };
  }));

  // ---- warnings & moderation ---------------------------------------------------------------------

  r.post('/me/warnings/ack', wrap((req) => { ackWarnings(requireUser(req).id); return { ok: true }; }));
  r.post('/me/level', wrap((req) => { const u = requireUser(req); pickLevel(u, req.body?.level); return { user: privateUser(getUserById(u.id)) }; }));
  r.get('/me/notices', wrap((req) => ({ notices: listNotices(requireUser(req).id) })));
  r.post('/me/notices/read', wrap((req) => { markNoticesRead(requireUser(req).id); return { ok: true }; }));

  const reportLimiter = rateLimiter({ windowMs: 60 * 60_000, max: 10 });
  r.post('/reports/:username', wrap((req) => {
    const u = requireUser(req);
    if (!reportLimiter.hit(u.id)) throw new HttpError(429, 'You can send ten reports an hour.');
    const target = getUserByUsername(req.params.username);
    if (!target) throw new HttpError(404, 'No such player.');
    return createReport(u, target, req.body, hub);
  }));

  const modLimiter = rateLimiter({ windowMs: 60_000, max: 60 });
  const modTarget = (req) => {
    const actor = requireUser(req);
    if (req.method !== 'GET' && !modLimiter.hit(actor.id)) throw new HttpError(429, 'Slow down a little.');
    const target = getUserByUsername(req.params.username);
    if (!target) throw new HttpError(404, 'No such player.');
    return [actor, target];
  };
  // Appeals. Banned players use their pass; muted players are signed in.
  const appealLimiter = rateLimiter({ windowMs: 10 * 60_000, max: 10 });
  r.get('/appeal/pass/:token', wrap((req) => appealState(userFromPass(req.params.token), 'ban')));
  r.post('/appeal/pass/:token', wrap((req) => {
    if (!appealLimiter.hit(req.ip)) throw new HttpError(429, 'Too many attempts. Try again later.');
    return submitAppeal(userFromPass(req.params.token), 'ban', req.body?.message, hub);
  }));
  r.get('/me/appeal', wrap((req) => appealState(requireUser(req), 'mute')));
  r.post('/me/appeal', wrap((req) => {
    const u = requireUser(req);
    if (!appealLimiter.hit(u.id)) throw new HttpError(429, 'Too many attempts. Try again later.');
    return submitAppeal(u, 'mute', req.body?.message, hub);
  }));
  r.get('/mod/appeals', wrap((req) => listAppeals(requireUser(req), req.query.status === 'decided' ? 'decided' : 'open')));
  r.post('/mod/appeals/:id/decide', wrap((req) => { const u = requireUser(req); return { ...decideAppeal(u, req.params.id, req.body, hub), ...listAppeals(u) }; }));
  r.post('/mod/appeals/:id/auto', wrap((req) => { const u = requireUser(req); return { result: autoReview(u, req.params.id, hub), ...listAppeals(u) }; }));

  r.get('/mod/users/:username', wrap((req) => modStatus(...modTarget(req))));
  r.post('/mod/users/:username/edit', wrap((req) => { const [a, t] = modTarget(req); editUser(a, t, req.body || {}, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/warn', wrap((req) => { const [a, t] = modTarget(req); warnUser(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/mute', wrap((req) => { const [a, t] = modTarget(req); muteUser(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/unmute', wrap((req) => { const [a, t] = modTarget(req); unmuteUser(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/ban', wrap((req) => { const [a, t] = modTarget(req); banUser(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/unban', wrap((req) => { const [a, t] = modTarget(req); unbanUser(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/unban-request', wrap((req) => { const [a, t] = modTarget(req); requestUnban(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));
  r.post('/mod/users/:username/perm', wrap((req) => { const [a, t] = modTarget(req); setPerm(a, t, req.body, hub); return modStatus(a, getUserById(t.id)); }));

  // Staff inbox: reports, unban requests, counts, and messages to the owner.
  r.get('/staff/counts', wrap((req) => staffCounts(requireUser(req)) || {}));
  r.get('/staff/reports', wrap((req) => listReports(requireUser(req), req.query.status === 'closed' ? 'closed' : 'open')));
  r.post('/staff/reports/:id/resolve', wrap((req) => { const u = requireUser(req); resolveReport(u, req.params.id, req.body, hub); return listReports(u); }));
  r.get('/staff/requests', wrap((req) => listRequests(requireUser(req), req.query.status === 'decided' ? 'decided' : 'open')));
  r.post('/staff/requests/:id/decide', wrap((req) => { const u = requireUser(req); decideRequest(u, req.params.id, req.body, hub); return listRequests(u); }));
  const ownerMsgLimiter = rateLimiter({ windowMs: 60 * 60_000, max: 10 });
  r.post('/staff/message-owner', wrap((req) => {
    const u = requireUser(req);
    if (!ownerMsgLimiter.hit(u.id)) throw new HttpError(429, 'You can send ten messages an hour.');
    return messageOwner(u, req.body, hub);
  }));

  // ---- friends & blocks -----------------------------------------------------------------------

  const target = (req) => {
    const t = getUserByUsername(req.params.username);
    if (!t) throw new HttpError(404, 'No such player.');
    return t;
  };

  r.get('/friends', wrap((req) => {
    const u = requireUser(req);
    const l = friendLists(u.id);
    const card = (x) => userCard(x, { online: hub.isOnline(x.id), playing: hub.playing(x.id), lastSeen: x.last_seen });
    return {
      friends: l.friends.map(card).sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeen - a.lastSeen),
      incoming: l.incoming.map(card),
      outgoing: l.outgoing.map(card),
      blocked: l.blocked.map((x) => userCard(x)),
    };
  }));

  r.post('/friends/:username', wrap((req) => {
    const u = requireUser(req);
    const t = target(req);
    const state = friendRequest(u.id, t.id);
    if (state === 'requested') hub.toUser(t.id, { t: 'friendRequest', from: userCard(u) });
    if (state === 'friends') hub.toUser(t.id, { t: 'friendAccepted', by: userCard(u) });
    return { state, relation: relationBetween(u.id, t.id) };
  }));

  r.delete('/friends/:username', wrap((req) => {
    const u = requireUser(req);
    const t = target(req);
    removeFriend(u.id, t.id);
    return { relation: relationBetween(u.id, t.id) };
  }));

  r.post('/blocks/:username', wrap((req) => {
    const u = requireUser(req);
    const t = target(req);
    block(u.id, t.id);
    return { relation: relationBetween(u.id, t.id) };
  }));

  r.delete('/blocks/:username', wrap((req) => {
    const u = requireUser(req);
    const t = target(req);
    unblock(u.id, t.id);
    return { relation: relationBetween(u.id, t.id) };
  }));

  r.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return r;
}

/** TOTP code or a one-time backup code. Updates replay counter / consumes the backup code. */
function checkSecondFactor(user, input, { allowBackup = true } = {}) {
  const code = String(input || '').trim();
  if (/^\d{6}$/.test(code.replace(/\s/g, ''))) {
    const counter = verifyTotp(user.totp_secret, code, user.totp_last);
    if (counter == null) return false;
    run('UPDATE users SET totp_last = ? WHERE id = ?', counter, user.id);
    return true;
  }
  if (!allowBackup) return false;
  const h = sha256(normalizeBackupCode(code));
  const codes = user.backup_codes;
  const i = codes.indexOf(h);
  if (i < 0) return false;
  codes.splice(i, 1);
  run('UPDATE users SET backup_codes = ? WHERE id = ?', JSON.stringify(codes), user.id);
  return true;
}

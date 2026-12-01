import { get, all, run, tx } from './db.js';
import { config } from './config.js';
import { randomId, safeJson, HttpError, cleanText, sha256 } from './util.js';
import { unreadNotices } from './notices.js';
import { normalizeRating, isProvisional, START_RD, START_VOL } from './rating.js';
import { USERNAME_RE, RESERVED_USERNAMES, LIMITS, SPEEDS, RANKS, BAN_CATEGORIES, SKILL_LEVELS, sanitizeGameplay, DEFAULT_GAMEPLAY } from '../public/js/shared/constants.js';
import { defaultTheme, sanitizeTheme, DEFAULT_THEME_ID, presetById, themeImages } from '../public/js/shared/themes.js';

export const START_RATING = 1500;

/** "Forever" for bans and mutes: 31 Dec 9999. */
export const PERMANENT = 253402300799000;
export const isBanned = (u, now = Date.now()) => Boolean(u && u.banned_until > now);
export const isMuted = (u, now = Date.now()) => Boolean(u && u.muted_until > now);
/** Shown to a banned player. */
export function banMessage(u) {
  const when = u.banned_until >= PERMANENT ? 'permanently' : `until ${new Date(u.banned_until).toUTCString().replace(/:\d\d GMT$/, ' UTC')}`;
  const cat = BAN_CATEGORIES[u.ban_category];
  return `This account is banned ${when}${cat ? ` for ${cat.label.toLowerCase()}` : ''}.${u.ban_reason ? ` Note from staff: ${u.ban_reason}` : ''}`;
}

export const isOwner = (u) => Boolean(u?.owner);
export const hasPerm = (u, p) => Array.isArray(u?.perms) && u.perms.includes(p);
/** Moderation level: 3 owner, 2 admin, 1 helper, 0 everyone else. */
export const modLevel = (u) => (isOwner(u) ? 3 : RANKS[u?.role]?.mod || 0);

/**
 * The Owner rank follows the Google accounts listed in OWNER_EMAILS. We only store a Google
 * handle when Google says the email is verified, so nobody can claim the rank with an
 * unverified address. Runs at boot and whenever sign-in links change.
 */
export function syncOwners() {
  const pick = (provider, col, list) => (list.length
    ? all(`SELECT DISTINCT user_id FROM identities WHERE provider = ? AND lower(${col}) IN (${list.map(() => '?').join(', ')})`, provider, ...list).map((r) => r.user_id)
    : []);
  const byId = config.ownerUserIds.filter((id) => get('SELECT 1 FROM users WHERE id = ?', id));
  const owners = [...new Set([...pick('google', 'handle', config.ownerEmails), ...pick('dev', 'subject', config.ownerDevNames), ...byId])];
  tx(() => {
    run('UPDATE users SET owner = 0 WHERE owner = 1');
    for (const id of owners) run('UPDATE users SET owner = 1, banned_until = 0, muted_until = 0 WHERE id = ?', id);
  });
  return owners;
}
export function defaultRatings() {
  return Object.fromEntries(SPEEDS.map((s) => [s, { r: START_RATING, n: 0, rd: START_RD, vol: START_VOL }]));
}

/** A brand-new player who hasn't played a rated game (or brought ratings) can still pick their level. */
export const canPickLevel = (u) => SPEEDS.every((s) => !u.ratings[s].n && !u.ratings[s].seeded && !u.ratings[s].picked);

export function rowToUser(row) {
  if (!row) return null;
  const settings = safeJson(row.settings, {});
  return {
    ...row,
    settings: {
      gameplay: sanitizeGameplay(settings.gameplay),
      theme: settings.theme ? sanitizeTheme(settings.theme) : defaultTheme(),
      themeId: settings.themeId || DEFAULT_THEME_ID,
      welcomed: Boolean(settings.welcomed),
    },
    ratings: (() => {
      const stored = safeJson(row.ratings, {});
      return Object.fromEntries(SPEEDS.map((s) => [s, normalizeRating(stored[s] || { r: START_RATING, n: 0, rd: START_RD })]));
    })(),
    stats: { w: 0, l: 0, d: 0, ...safeJson(row.stats, {}) },
    backup_codes: safeJson(row.backup_codes, []),
    perms: safeJson(row.perms, []),
  };
}

export const getUserById = (id) => rowToUser(get('SELECT * FROM users WHERE id = ?', id));
export const getUserByUsername = (name) => rowToUser(get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', String(name || '')));

export const findIdentity = (provider, subject) => get('SELECT * FROM identities WHERE provider = ? AND subject = ?', provider, String(subject));
export const identitiesOf = (userId) => all('SELECT provider, handle, created_at FROM identities WHERE user_id = ? ORDER BY created_at', userId);

export function linkIdentity(userId, provider, subject, handle) {
  const existing = findIdentity(provider, subject);
  if (existing && existing.user_id !== userId) throw new HttpError(409, `That ${provider} account is already linked to a different account here.`);
  // One identity per provider per user: replace an older link.
  run('DELETE FROM identities WHERE user_id = ? AND provider = ? AND subject != ?', userId, provider, String(subject));
  run(
    'INSERT INTO identities (provider, subject, user_id, handle, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(provider, subject) DO UPDATE SET handle = excluded.handle',
    provider, String(subject), userId, handle || '', Date.now(),
  );
  if (provider === 'google' || provider === 'dev') syncOwners();
}

export function unlinkIdentity(userId, provider) {
  const ids = identitiesOf(userId);
  if (!ids.some((i) => i.provider === provider)) throw new HttpError(404, 'Not linked.');
  if (ids.filter((i) => i.provider !== 'dev').length <= 1 && provider !== 'dev') {
    throw new HttpError(400, 'This is your only way to sign in. Link another account first.');
  }
  run('DELETE FROM identities WHERE user_id = ? AND provider = ?', userId, provider);
  if (provider === 'google') syncOwners();
}

export function validateUsername(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) {
    return `Usernames are ${LIMITS.usernameMin}–${LIMITS.usernameMax} characters: letters, numbers, _ or -, starting with a letter or number.`;
  }
  if (RESERVED_USERNAMES.has(name.toLowerCase())) return 'That username is reserved.';
  return null;
}

export function usernameTaken(name, exceptUserId = '') {
  return Boolean(get('SELECT 1 FROM users WHERE username = ? COLLATE NOCASE AND id != ?', name, exceptUserId));
}

/** Turn any hint ("Jane Doe", "jane.doe@gmail.com", "Hikaru") into a free, valid username. */
export function suggestUsername(hint) {
  let base = String(hint || '').split('@')[0].normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '');
  base = base.replace(/^[_-]+/, '').slice(0, LIMITS.usernameMax);
  if (base.length < LIMITS.usernameMin) base = `player${base}`;
  if (!validateUsername(base) && !usernameTaken(base)) return base;
  for (let i = 0; i < 50; i++) {
    const suffix = String(Math.floor(Math.random() * (i < 20 ? 1000 : 1_000_000)));
    const cand = base.slice(0, LIMITS.usernameMax - suffix.length) + suffix;
    if (!validateUsername(cand) && !usernameTaken(cand)) return cand;
  }
  return `player${randomId(6).replace(/[^A-Za-z0-9]/g, '')}`.slice(0, LIMITS.usernameMax);
}

export function createUser({ usernameHint, displayName = '', avatar = '', country = '', location = '', ratingsSeed = null, settings = null }) {
  const id = randomId(12);
  const now = Date.now();
  const ratings = defaultRatings();
  if (ratingsSeed) {
    for (const s of SPEEDS) {
      const r = ratingsSeed[s];
      // Brought from Lichess or chess.com: fairly sure already, so smaller swings than a fresh 1500.
      if (Number.isFinite(r) && r > 400 && r < 3500) ratings[s] = { r: Math.round(r), n: 0, rd: 150, vol: START_VOL, seeded: true };
    }
  }
  const st = { gameplay: { ...DEFAULT_GAMEPLAY }, theme: defaultTheme(), themeId: DEFAULT_THEME_ID, welcomed: false, ...(settings || {}) };
  return tx(() => {
    const username = suggestUsername(usernameHint);
    run(
      `INSERT INTO users (id, username, display_name, avatar, country, location, settings, ratings, stats, created_at, last_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, username, cleanText(displayName, LIMITS.displayName), avatar, /^[A-Z]{2}$/.test(country) ? country : '',
      cleanText(location, LIMITS.location), JSON.stringify(st), JSON.stringify(ratings), JSON.stringify({ w: 0, l: 0, d: 0 }), now, now,
    );
    return getUserById(id);
  });
}

const USERNAME_COOLDOWN = 24 * 3600_000;

export function updateProfile(user, input) {
  const sets = [];
  const vals = [];
  if (input.username !== undefined && input.username !== user.username) {
    const name = String(input.username).trim();
    const err = validateUsername(name);
    if (err) throw new HttpError(400, err);
    if (name.toLowerCase() !== user.username.toLowerCase()) {
      if (usernameTaken(name, user.id)) throw new HttpError(409, 'That username is taken.');
      if (user.username_changed_at && Date.now() - user.username_changed_at < USERNAME_COOLDOWN) {
        throw new HttpError(429, 'You can change your username once every 24 hours.');
      }
      sets.push('username_changed_at = ?');
      vals.push(Date.now());
    }
    sets.push('username = ?');
    vals.push(name);
  }
  if (input.displayName !== undefined) { sets.push('display_name = ?'); vals.push(cleanText(input.displayName, LIMITS.displayName).replace(/\n/g, ' ')); }
  if (input.bio !== undefined) { sets.push('bio = ?'); vals.push(cleanText(input.bio, LIMITS.bio)); }
  if (input.location !== undefined) { sets.push('location = ?'); vals.push(cleanText(input.location, LIMITS.location).replace(/\n/g, ' ')); }
  if (input.country !== undefined) {
    const c = String(input.country || '').toUpperCase();
    if (c && !/^[A-Z]{2}$/.test(c)) throw new HttpError(400, 'Invalid country.');
    sets.push('country = ?');
    vals.push(c);
  }
  if (!sets.length) return user;
  run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...vals, user.id);
  return getUserById(user.id);
}

export function setAvatar(userId, url) {
  run('UPDATE users SET avatar = ? WHERE id = ?', url, userId);
}

/**
 * Merge settings. Returns { user, removedImages } so replaced uploads can be deleted.
 */
export function updateSettings(user, patch) {
  const cur = user.settings;
  const next = { ...cur };
  if (patch.gameplay) next.gameplay = sanitizeGameplay(patch.gameplay, cur.gameplay);
  if (patch.theme) {
    next.theme = sanitizeTheme(patch.theme, { allowImage: (u) => u.startsWith(`/uploads/${user.id}-`) });
    next.themeId = typeof patch.themeId === 'string' && (patch.themeId === 'custom' || presetById(patch.themeId)) ? patch.themeId : 'custom';
  }
  if (patch.welcomed === true) next.welcomed = true;
  run('UPDATE users SET settings = ? WHERE id = ?', JSON.stringify(next), user.id);
  const before = new Set(themeImages(cur.theme));
  for (const u of themeImages(next.theme)) before.delete(u);
  return { user: getUserById(user.id), removedImages: [...before] };
}

export function touch(userId) {
  run('UPDATE users SET last_seen = ? WHERE id = ?', Date.now(), userId);
}

/** Small card used in lobbies, games, friend lists. */
export function userCard(u, extra = {}) {
  if (!u) return { username: 'deleted', displayName: '', avatar: '', country: '', ratings: {} };
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatar: u.avatar,
    country: u.country,
    ranks: [isOwner(u) ? 'owner' : null, u.role && u.role !== 'owner' && RANKS[u.role] ? u.role : null].filter(Boolean),
    title: u.title || '',
    ratings: Object.fromEntries(Object.entries(u.ratings).map(([k, v]) => [k, { r: v.r, n: v.n, p: isProvisional(v) }])),
    ...extra,
  };
}

// ---- player search -------------------------------------------------------------------------------

/** Edit distance, giving up early once it's clearly over `max`. */
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Are all of q's letters in s, in order? ("bryceho" is in "brycecho".) */
function inOrder(q, s) {
  let i = 0;
  for (const ch of s) if (ch === q[i] && ++i === q.length) return true;
  return false;
}

/**
 * Find players by name, ignoring capitals. Best matches first:
 * exact name, name starts with it, name contains it, display name contains it,
 * then near-misses (a letter or two missing, extra or swapped).
 */
export function searchUsers(query, limit = 30) {
  const text = String(query || '').trim().toLowerCase().slice(0, 40);
  const q = text.replace(/[^a-z0-9_-]/g, '').slice(0, 24);
  if (!q && text.length < 2) return [];
  const typos = q.length >= 6 ? 2 : q.length >= 4 ? 1 : 0;
  const hits = [];
  for (const row of all('SELECT id, username, display_name, last_seen FROM users LIMIT 100000')) {
    const name = row.username.toLowerCase();
    let score = -1;
    if (q && name === q) score = 0;
    else if (q && name.startsWith(q)) score = 1;
    else if (q && name.includes(q)) score = 2;
    else if (text.length >= 2 && row.display_name.toLowerCase().includes(text)) score = 3;
    else if (q.length >= 3 && inOrder(q, name)) score = 4;
    else if (typos && editDistance(q, name, typos) <= typos) score = 5;
    if (score >= 0) hits.push({ id: row.id, score, seen: row.last_seen, len: name.length });
  }
  hits.sort((a, b) => a.score - b.score || a.len - b.len || b.seen - a.seen);
  return hits.slice(0, limit).map((x) => getUserById(x.id)).filter(Boolean);
}

/** One-time "what's your level?" for new players: sets every speed, still fully provisional. */
export function pickLevel(u, level) {
  const lv = SKILL_LEVELS.find((x) => x.id === level);
  if (!lv) throw new HttpError(400, 'Pick one of the levels.');
  if (!canPickLevel(u)) throw new HttpError(409, 'Your rating is already set by your games.');
  const ratings = Object.fromEntries(SPEEDS.map((s) => [s, { r: lv.rating, n: 0, rd: START_RD, vol: START_VOL, picked: true }]));
  run('UPDATE users SET ratings = ? WHERE id = ?', JSON.stringify(ratings), u.id);
}

export function unseenWarnings(userId) {
  return all('SELECT id, reason, created_at AS createdAt FROM warnings WHERE user_id = ? AND seen_at IS NULL ORDER BY id', userId);
}

/** Full private view for /api/me. */
export function privateUser(u) {
  return {
    ...userCard(u),
    bio: u.bio,
    location: u.location,
    createdAt: u.created_at,
    stats: u.stats,
    settings: u.settings,
    twoFactor: Boolean(u.totp_enabled),
    backupCodesLeft: u.backup_codes.length,
    identities: identitiesOf(u.id).map((i) => ({ provider: i.provider, handle: i.provider === 'google' ? maskEmail(i.handle) : i.handle, since: i.created_at })),
    usernameChangedAt: u.username_changed_at,
    mutedUntil: isMuted(u) ? u.muted_until : 0,
    modLevel: modLevel(u),
    perms: u.perms,
    canPickLevel: canPickLevel(u),
    unreadNotices: unreadNotices(u.id),
    warnings: unseenWarnings(u.id),
  };
}

function maskEmail(e) {
  const [a, d] = String(e).split('@');
  if (!d) return '';
  return `${a.slice(0, 2)}${'•'.repeat(Math.max(1, a.length - 2))}@${d}`;
}

// ---- relations (friends / requests / blocks) ---------------------------------------------------

const hasRel = (a, b, kind) => Boolean(get('SELECT 1 FROM relations WHERE user_id = ? AND other_id = ? AND kind = ?', a, b, kind));

export function relationBetween(meId, otherId) {
  if (!meId || meId === otherId) return null;
  return {
    friends: hasRel(meId, otherId, 'friend'),
    requested: hasRel(meId, otherId, 'request'),
    incoming: hasRel(otherId, meId, 'request'),
    blocked: hasRel(meId, otherId, 'block'),
    blockedBy: hasRel(otherId, meId, 'block'),
  };
}

export const isBlockedEither = (a, b) => hasRel(a, b, 'block') || hasRel(b, a, 'block');
export const areFriends = (a, b) => hasRel(a, b, 'friend');

export function friendRequest(meId, otherId) {
  if (meId === otherId) throw new HttpError(400, "You can't friend yourself.");
  if (isBlockedEither(meId, otherId)) throw new HttpError(403, 'Not possible with this player.');
  const now = Date.now();
  return tx(() => {
    if (hasRel(meId, otherId, 'friend')) return 'friends';
    if (hasRel(otherId, meId, 'request')) {
      run('DELETE FROM relations WHERE ((user_id = ? AND other_id = ?) OR (user_id = ? AND other_id = ?)) AND kind = ?', meId, otherId, otherId, meId, 'request');
      run('INSERT OR IGNORE INTO relations VALUES (?, ?, ?, ?)', meId, otherId, 'friend', now);
      run('INSERT OR IGNORE INTO relations VALUES (?, ?, ?, ?)', otherId, meId, 'friend', now);
      return 'friends';
    }
    const pending = get("SELECT COUNT(*) AS n FROM relations WHERE user_id = ? AND kind = 'request'", meId).n;
    if (pending >= 100) throw new HttpError(429, 'Too many pending friend requests.');
    run('INSERT OR IGNORE INTO relations VALUES (?, ?, ?, ?)', meId, otherId, 'request', now);
    return 'requested';
  });
}

/** Unfriend, cancel an outgoing request or decline an incoming one. */
export function removeFriend(meId, otherId) {
  run(
    `DELETE FROM relations WHERE kind IN ('friend', 'request') AND ((user_id = ? AND other_id = ?) OR (user_id = ? AND other_id = ?))`,
    meId, otherId, otherId, meId,
  );
}

export function block(meId, otherId) {
  if (meId === otherId) throw new HttpError(400, "You can't block yourself.");
  tx(() => {
    removeFriend(meId, otherId);
    run('INSERT OR IGNORE INTO relations VALUES (?, ?, ?, ?)', meId, otherId, 'block', Date.now());
  });
}

export const unblock = (meId, otherId) => run("DELETE FROM relations WHERE user_id = ? AND other_id = ? AND kind = 'block'", meId, otherId);

export function friendIds(userId) {
  return all("SELECT other_id FROM relations WHERE user_id = ? AND kind = 'friend'", userId).map((r) => r.other_id);
}

export function friendLists(userId) {
  const load = (sql) => all(sql, userId).map((r) => getUserById(r.id)).filter(Boolean);
  return {
    friends: load("SELECT other_id AS id FROM relations WHERE user_id = ? AND kind = 'friend'"),
    incoming: load("SELECT user_id AS id FROM relations WHERE other_id = ? AND kind = 'request'"),
    outgoing: load("SELECT other_id AS id FROM relations WHERE user_id = ? AND kind = 'request'"),
    blocked: load("SELECT other_id AS id FROM relations WHERE user_id = ? AND kind = 'block'"),
  };
}

export function deleteUser(userId) {
  // Games keep their ids; the cards show "deleted".
  run('DELETE FROM users WHERE id = ?', userId);
}

// ---- appeal passes (banned players can't sign in, so they get one of these) ----------------------

const PASS_TTL = 2 * 3600_000;

export function createAppealPass(userId) {
  const token = randomId(32);
  run('INSERT INTO appeal_tokens (id, user_id, expires_at) VALUES (?, ?, ?)', sha256(token), userId, Date.now() + PASS_TTL);
  return token;
}

export function userFromPass(token) {
  const t = String(token || '');
  if (!t || t.length > 100) throw new HttpError(404, 'This appeal link has expired. Try signing in again to get a new one.');
  const row = get('SELECT * FROM appeal_tokens WHERE id = ? AND expires_at > ?', sha256(t), Date.now());
  const u = row && getUserById(row.user_id);
  if (!u) throw new HttpError(404, 'This appeal link has expired. Try signing in again to get a new one.');
  return u;
}

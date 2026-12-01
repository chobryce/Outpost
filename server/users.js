import { get, all, run, tx } from './db.js';
import { randomId, safeJson, HttpError, cleanText } from './util.js';
import { USERNAME_RE, RESERVED_USERNAMES, LIMITS, SPEEDS, sanitizeGameplay, DEFAULT_GAMEPLAY } from '../public/js/shared/constants.js';
import { defaultTheme, sanitizeTheme, DEFAULT_THEME_ID, presetById, themeImages } from '../public/js/shared/themes.js';

export const START_RATING = 1500;

export function defaultRatings() {
  return Object.fromEntries(SPEEDS.map((s) => [s, { r: START_RATING, n: 0 }]));
}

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
    ratings: { ...defaultRatings(), ...safeJson(row.ratings, {}) },
    stats: { w: 0, l: 0, d: 0, ...safeJson(row.stats, {}) },
    backup_codes: safeJson(row.backup_codes, []),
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
}

export function unlinkIdentity(userId, provider) {
  const ids = identitiesOf(userId);
  if (!ids.some((i) => i.provider === provider)) throw new HttpError(404, 'Not linked.');
  if (ids.filter((i) => i.provider !== 'dev').length <= 1 && provider !== 'dev') {
    throw new HttpError(400, 'This is your only way to sign in. Link another account first.');
  }
  run('DELETE FROM identities WHERE user_id = ? AND provider = ?', userId, provider);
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
      if (Number.isFinite(r) && r > 400 && r < 3500) ratings[s] = { r: Math.round(r), n: 0, seeded: true };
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
    ratings: Object.fromEntries(Object.entries(u.ratings).map(([k, v]) => [k, { r: v.r, n: v.n }])),
    ...extra,
  };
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

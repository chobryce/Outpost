// Ranks, titles and moderation. The owner (OWNER_EMAILS in .env) can do everything here, and
// nobody else can touch the owner's account at all. Admins can warn, mute, ban and unban;
// helpers can warn and give short mutes, and unban only with an admin's permission or approval.
// Nobody can act on someone of equal or higher rank, and nobody can moderate themselves.
import { all, get, run } from './db.js';
import { HttpError, cleanText, safeJson } from './util.js';
import {
  getUserById, userCard, isOwner, isBanned, isMuted, modLevel, hasPerm, banMessage, createAppealPass, PERMANENT, START_RATING,
} from './users.js';
import { notify } from './notices.js';
import { rdFromGames } from './rating.js';
import { pingStaff } from './staff.js';
import {
  RANKS, ASSIGNABLE_RANKS, TITLES, TITLE_RE, RATING_MIN, RATING_MAX, SPEEDS, LIMITS, MUTE_DURATIONS, BAN_DURATIONS, BAN_CATEGORIES,
  LIFT_REASONS, GRANTABLE_PERMS,
} from '../public/js/shared/constants.js';

const HELPER_MAX_MUTE = 1440; // helpers: one day at most, never permanent
const GAMES_MAX = 100_000;
const EARLIEST_JOIN = Date.UTC(1970, 0, 1);

export function log(actor, target, action, detail = {}) {
  run('INSERT INTO mod_log (actor_id, target_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)',
    actor?.id || null, target.id, action, JSON.stringify(detail), Date.now());
}

/** What `actor` may do to `target`. */
export function permissions(actor, target) {
  const a = modLevel(actor);
  const self = actor.id === target.id;
  // The owner's account is locked for everyone but the owner: not even another owner can edit it.
  const locked = isOwner(target) && !self;
  const outranks = a > modLevel(target) && !locked;
  const unbanPerm = a >= 2 || (a === 1 && hasPerm(actor, 'unban'));
  return {
    view: a >= 1,
    locked,
    edit: a >= 3 && !locked, // ranks, titles, ratings, join dates (yours included)
    warn: a >= 1 && !self && outranks,
    mute: a >= 1 && !self && outranks,
    ban: a >= 2 && !self && outranks,
    unban: !self && outranks && unbanPerm,
    requestUnban: a === 1 && !self && outranks && !unbanPerm,
    grant: a >= 2 && !self && outranks && target.role === 'helper',
    muteChoices: a >= 2 ? MUTE_DURATIONS : MUTE_DURATIONS.filter(([m]) => m != null && m <= HELPER_MAX_MUTE),
    banChoices: BAN_DURATIONS,
  };
}

export const OWNER_LOCKED = "This is the owner's account. Only the owner can change anything on it. If something looks wrong, message the owner.";

/** permissions(), but refuses outright when the target is the (locked) owner account. */
function perms(actor, target) {
  const can = permissions(actor, target);
  if (can.locked) throw new HttpError(403, OWNER_LOCKED);
  return can;
}

function need(ok, msg = "You don't have permission to do that.") {
  if (!ok) throw new HttpError(403, msg);
}

function reasonOf(input) {
  return cleanText(input?.reason, LIMITS.modReason).replace(/\n+/g, ' ');
}

/**
 * When a punishment ends: either a preset ({ minutes }, null = permanent) or an exact end time
 * ({ until }: a timestamp or an ISO date string). Helpers are capped at one day either way.
 */
function untilFrom(input, allowed, maxMinutes = Infinity) {
  const now = Date.now();
  if (input?.until !== undefined && input.until !== null && input.until !== '') {
    const t = typeof input.until === 'number' ? input.until : Date.parse(String(input.until));
    if (!Number.isFinite(t)) throw new HttpError(400, "That end date isn't valid.");
    if (t <= now + 60_000) throw new HttpError(400, 'The end date has to be in the future.');
    if (t > PERMANENT) throw new HttpError(400, 'Use "Permanently" for anything that long.');
    if (t > now + maxMinutes * 60_000) throw new HttpError(403, 'Helpers can mute for one day at most.');
    return Math.round(t);
  }
  const raw = input?.minutes;
  const m = raw === null || raw === undefined || raw === 'permanent' ? null : Number(raw);
  if (!allowed.some(([v]) => v === m)) throw new HttpError(400, 'Pick one of the listed durations or an end date.');
  return m === null ? PERMANENT : now + m * 60_000;
}

const describeUntil = (until) => (until >= PERMANENT ? 'permanent' : new Date(until).toISOString());

export function modStatus(actor, target) {
  const can = permissions(actor, target);
  need(can.view);
  if (can.locked) {
    // Staff only learn that the account is protected; its record stays with the owner.
    return { user: { ...userCard(target), owner: true, createdAt: target.created_at }, locked: true, can: { view: true, locked: true } };
  }
  const names = new Map();
  const nameOf = (id) => {
    if (!names.has(id)) names.set(id, getUserById(id)?.username || 'deleted');
    return names.get(id);
  };
  return {
    user: { ...userCard(target), role: target.role || '', owner: isOwner(target), createdAt: target.created_at, perms: target.perms, stats: target.stats },
    pendingRequest: openRequestFor(target.id) ? true : false,
    banned: isBanned(target) ? { until: target.banned_until, reason: target.ban_reason, category: target.ban_category, permanent: target.banned_until >= PERMANENT } : null,
    muted: isMuted(target) ? { until: target.muted_until, reason: target.mute_reason, permanent: target.muted_until >= PERMANENT } : null,
    warnings: all('SELECT reason, created_at AS createdAt, seen_at AS seenAt, by_id FROM warnings WHERE user_id = ? ORDER BY id DESC LIMIT 20', target.id)
      .map((w) => ({ reason: w.reason, createdAt: w.createdAt, seen: Boolean(w.seenAt), by: w.by_id ? nameOf(w.by_id) : '' })),
    log: all('SELECT actor_id, action, detail, created_at FROM mod_log WHERE target_id = ? ORDER BY id DESC LIMIT 30', target.id)
      .map((l) => ({ by: l.actor_id ? nameOf(l.actor_id) : '', action: l.action, detail: safeJson(l.detail, {}), at: l.created_at })),
    can: { ...can, assignableRanks: ASSIGNABLE_RANKS, grantable: GRANTABLE_PERMS },
  };
}

/** Owner only: rank, title, ratings, join date. Any field may be left out. */
export function editUser(actor, target, input, hub) {
  const can = perms(actor, target);
  need(can.edit, 'Only the owner can change ranks, titles, ratings and join dates.');
  const sets = [];
  const vals = [];
  const changes = {};
  let ratingsAfter = target.ratings;

  if (input.role !== undefined) {
    const role = String(input.role || '');
    if (role && !ASSIGNABLE_RANKS.includes(role)) throw new HttpError(400, 'Unknown rank.');
    if (role !== (target.role || '')) {
      sets.push('role = ?'); vals.push(role); changes.rank = role ? RANKS[role].label : 'none';
      if (role !== 'helper' && target.perms.length) { sets.push("perms = '[]'"); } // helper-only powers go with the rank
    }
  }

  // Ratings and games played (games decide the provisional "?": under 10 games).
  const hasRatings = input.ratings && typeof input.ratings === 'object';
  const hasGames = input.games && typeof input.games === 'object';
  if (hasRatings || hasGames) {
    const next = Object.fromEntries(SPEEDS.map((s) => [s, { ...(target.ratings[s] || { r: START_RATING, n: 0 }) }]));
    let touched = false;
    for (const s of SPEEDS) {
      const rv = hasRatings ? input.ratings[s] : undefined;
      if (rv !== undefined && rv !== '') {
        const r = Number(rv);
        if (!Number.isInteger(r) || r < RATING_MIN || r > RATING_MAX) throw new HttpError(400, `Ratings are whole numbers from ${RATING_MIN} to ${RATING_MAX}.`);
        if (r !== next[s].r) { next[s].r = r; next[s].picked = true; changes[s] = r; touched = true; }
      }
      const gv = hasGames ? input.games[s] : undefined;
      if (gv !== undefined && gv !== '') {
        const n = Number(gv);
        if (!Number.isInteger(n) || n < 0 || n > GAMES_MAX) throw new HttpError(400, `Games played is a whole number from 0 to ${GAMES_MAX.toLocaleString('en-US')}.`);
        // Games played also sets how sure the rating is: 10+ games counts as settled (no "?").
        if (n !== next[s].n) { next[s].n = n; next[s].rd = rdFromGames(n); changes[`${s} games`] = n; touched = true; }
      }
    }
    if (touched) { sets.push('ratings = ?'); vals.push(JSON.stringify(next)); }
    ratingsAfter = next;
  }

  // The overall record on the profile ("N games · W won, L lost, D drawn").
  if (input.stats && typeof input.stats === 'object') {
    const next = { ...target.stats };
    let touched = false;
    for (const k of ['w', 'l', 'd']) {
      const v = input.stats[k];
      if (v === undefined || v === '') continue;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > GAMES_MAX) throw new HttpError(400, `Wins, losses and draws are whole numbers from 0 to ${GAMES_MAX.toLocaleString('en-US')}.`);
      if (n !== next[k]) { next[k] = n; changes[{ w: 'won', l: 'lost', d: 'drawn' }[k]] = n; touched = true; }
    }
    if (touched) { sets.push('stats = ?'); vals.push(JSON.stringify(next)); }
  }

  if (input.title !== undefined) {
    const title = String(input.title || '').trim().toUpperCase();
    if (title && !TITLE_RE.test(title)) throw new HttpError(400, 'Titles are 1–6 letters or numbers, like GM or GOAT.');
    if (title !== (target.title || '')) {
      const need = TITLES[title]?.min;
      const best = Math.max(...SPEEDS.map((s) => ratingsAfter[s]?.r || 0));
      if (need && best < need) {
        throw new HttpError(400, `${TITLES[title].name} needs a ${need}+ rating in at least one speed. ${target.username}'s best is ${best}.`);
      }
      sets.push('title = ?'); vals.push(title); changes.title = title || 'none';
    }
  }

  if (input.joined !== undefined) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input.joined));
    if (!m) throw new HttpError(400, 'Pick a join date.');
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    // Noon UTC, so the calendar day reads the same in every time zone that shows it as UTC.
    const ts = Date.UTC(y, mo - 1, d, 12);
    const check = new Date(ts);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new HttpError(400, "That date doesn't exist.");
    if (ts < EARLIEST_JOIN || ts > Date.now() + 86_400_000) throw new HttpError(400, 'Join dates go from 1 January 1970 to today.');
    if (ts !== target.created_at) { sets.push('created_at = ?'); vals.push(ts); changes.joined = m[0]; }
  }

  if (!sets.length) return { changed: false };
  run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...vals, target.id);
  log(actor, target, 'edit', changes);
  hub?.toUser(target.id, { t: 'refreshMe' });
  return { changed: true };
}

export function warnUser(actor, target, input, hub) {
  need(perms(actor, target).warn);
  const reason = reasonOf(input);
  if (!reason) throw new HttpError(400, 'Write what the warning is for.');
  const now = Date.now();
  const r = run('INSERT INTO warnings (user_id, by_id, reason, created_at) VALUES (?, ?, ?, ?)', target.id, actor.id, reason, now);
  log(actor, target, 'warn', { reason });
  hub?.toUser(target.id, { t: 'warning', warning: { id: Number(r.lastInsertRowid), reason, createdAt: now } });
  return { ok: true };
}

export function muteUser(actor, target, input, hub) {
  const can = perms(actor, target);
  need(can.mute);
  const until = untilFrom(input, can.muteChoices, modLevel(actor) >= 2 ? Infinity : HELPER_MAX_MUTE);
  const reason = reasonOf(input);
  run('UPDATE users SET muted_until = ?, mute_reason = ? WHERE id = ?', until, reason, target.id);
  log(actor, target, 'mute', { until: describeUntil(until), reason });
  hub?.toUser(target.id, { t: 'modNotice', kind: 'muted', until, permanent: until >= PERMANENT, reason });
  return { ok: true };
}

function liftReason(input) {
  const key = String(input?.reason || '');
  if (!LIFT_REASONS[key]) throw new HttpError(400, 'Pick why it is being lifted.');
  return { key, label: LIFT_REASONS[key], note: cleanText(input?.note, LIMITS.modReason).replace(/\n+/g, ' ') };
}

const liftBody = (r, tail) => `Reason: ${r.label}.${r.note ? ` Note from staff: ${r.note}` : ''} ${tail}`;

/** Close anything still open about a punishment that has just been lifted. */
function closeOpen(actor, target, kind, text) {
  run("UPDATE appeals SET status = 'accepted', reply = ?, decided_by = ?, decided_at = ? WHERE user_id = ? AND kind = ? AND status = 'open'",
    text, actor.id, Date.now(), target.id, kind);
  if (kind === 'ban') {
    run("UPDATE unban_requests SET status = 'approved', reply = ?, decided_by = ?, decided_at = ? WHERE target_id = ? AND status = 'open'",
      'Unbanned directly.', actor.id, Date.now(), target.id);
  }
}

export function unmuteUser(actor, target, input, hub) {
  need(perms(actor, target).mute);
  if (!isMuted(target)) throw new HttpError(409, `${target.username} isn't muted.`);
  const r = liftReason(input);
  run("UPDATE users SET muted_until = 0, mute_reason = '' WHERE id = ?", target.id);
  log(actor, target, 'unmute', { reason: r.label, note: r.note });
  closeOpen(actor, target, 'mute', `Lifted by staff: ${r.label}.`);
  hub?.toUser(target.id, { t: 'modNotice', kind: 'unmuted' });
  notify(target.id, { kind: 'unmute', title: 'Your mute has been lifted', body: liftBody(r, 'You can chat again.') }, hub);
  pingStaff(hub, 'appeal');
  return { ok: true };
}

export function banUser(actor, target, input, hub) {
  const can = perms(actor, target);
  need(can.ban);
  const until = untilFrom(input, can.banChoices);
  const reason = reasonOf(input);
  const category = String(input?.category || '');
  if (!BAN_CATEGORIES[category]) throw new HttpError(400, 'Pick what the ban is for.');
  run('UPDATE users SET banned_until = ?, ban_reason = ?, ban_category = ? WHERE id = ?', until, reason, category, target.id);
  run('DELETE FROM sessions WHERE user_id = ?', target.id);
  log(actor, target, 'ban', { until: describeUntil(until), category: BAN_CATEGORIES[category].label, reason });
  hub?.kick(target.id, {
    t: 'banned', message: banMessage(getUserById(target.id)), appeal: createAppealPass(target.id),
    until, permanent: until >= PERMANENT, category: BAN_CATEGORIES[category].label, reason,
  });
  return { ok: true };
}

function liftBan(actor, target, r, hub, extra = {}) {
  run("UPDATE users SET banned_until = 0, ban_reason = '', ban_category = '' WHERE id = ?", target.id);
  log(actor, target, 'unban', { reason: r.label, note: r.note, ...extra });
  closeOpen(actor, target, 'ban', `Lifted by staff: ${r.label}.`);
  notify(target.id, { kind: 'unban', title: 'Your ban has been lifted', body: liftBody(r, 'Welcome back: you can sign in and play again.') }, hub);
  pingStaff(hub, 'request');
}

export function unbanUser(actor, target, input, hub) {
  const can = perms(actor, target);
  need(can.unban, can.requestUnban ? 'Helpers need an admin to approve an unban: send a request instead.' : "You don't have permission to do that.");
  if (!isBanned(target)) throw new HttpError(409, `${target.username} isn't banned.`);
  liftBan(actor, target, liftReason(input), hub);
  return { ok: true };
}

// ---- unban requests (helpers without the unban permission) -------------------------------------

const openRequestFor = (targetId) => get("SELECT * FROM unban_requests WHERE target_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1", targetId);

export function requestUnban(actor, target, input, hub) {
  need(perms(actor, target).requestUnban);
  if (!isBanned(target)) throw new HttpError(409, `${target.username} isn't banned.`);
  if (openRequestFor(target.id)) throw new HttpError(409, 'An unban request for this player is already waiting.');
  const r = liftReason(input);
  run('INSERT INTO unban_requests (requester_id, target_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?)', actor.id, target.id, r.key, r.note, Date.now());
  log(actor, target, 'unban-request', { reason: r.label, note: r.note });
  pingStaff(hub, 'request');
  return { ok: true };
}

const canDecideRequest = (actor, target) => modLevel(actor) >= 2 && actor.id !== target.id && modLevel(actor) > modLevel(target) && !(isOwner(target) && actor.id !== target.id);

export function requestCount(actor) {
  if (modLevel(actor) < 2) return 0;
  return all("SELECT target_id FROM unban_requests WHERE status = 'open'").filter((r) => {
    const t = getUserById(r.target_id);
    return t && canDecideRequest(actor, t);
  }).length;
}

export function listRequests(actor, status = 'open') {
  need(modLevel(actor) >= 2, 'Only admins and the owner can see unban requests.');
  const rows = status === 'open'
    ? all("SELECT * FROM unban_requests WHERE status = 'open' ORDER BY created_at LIMIT 100")
    : all("SELECT * FROM unban_requests WHERE status != 'open' ORDER BY decided_at DESC LIMIT 50");
  const out = [];
  for (const q of rows) {
    const target = getUserById(q.target_id);
    if (!target) continue;
    const handle = canDecideRequest(actor, target);
    if (status === 'open' && !handle) continue;
    out.push({
      id: q.id, status: q.status, reason: LIFT_REASONS[q.reason] || q.reason, note: q.note, reply: q.reply,
      createdAt: q.created_at, decidedAt: q.decided_at,
      user: userCard(target),
      requester: q.requester_id ? userCard(getUserById(q.requester_id)) : null,
      decidedBy: q.decided_by ? getUserById(q.decided_by)?.username || '' : '',
      ban: isBanned(target) ? { until: target.banned_until, permanent: target.banned_until >= PERMANENT, category: BAN_CATEGORIES[target.ban_category]?.label || '', reason: target.ban_reason } : null,
      canHandle: handle,
    });
  }
  return { requests: out };
}

export function decideRequest(actor, id, input, hub) {
  const q = get('SELECT * FROM unban_requests WHERE id = ?', Number(id));
  if (!q) throw new HttpError(404, 'Request not found.');
  if (q.status !== 'open') throw new HttpError(409, 'That request has already been decided.');
  const target = getUserById(q.target_id);
  if (!target) throw new HttpError(404, 'That player no longer exists.');
  need(canDecideRequest(actor, target), 'Only admins and the owner who outrank this player can decide.');
  const approve = String(input?.decision) === 'approve';
  const reply = cleanText(input?.reply, LIMITS.modReason).replace(/\n+/g, ' ');
  const requester = q.requester_id ? getUserById(q.requester_id) : null;
  if (approve && isBanned(target)) {
    liftBan(actor, target, { key: q.reason, label: LIFT_REASONS[q.reason] || 'Other', note: q.note }, hub, { requestedBy: requester?.username || '' });
  }
  run('UPDATE unban_requests SET status = ?, reply = ?, decided_by = ?, decided_at = ? WHERE id = ?', approve ? 'approved' : 'denied', reply, actor.id, Date.now(), q.id);
  if (!approve) log(actor, target, 'unban-request-denied', { reply });
  if (requester) {
    notify(requester.id, {
      kind: 'request',
      title: `Your request to unban ${target.username} was ${approve ? 'approved' : 'denied'}`,
      body: reply ? `Reply: ${reply}` : '',
      link: `#/@/${encodeURIComponent(target.username)}`,
    }, hub);
  }
  pingStaff(hub, 'request');
  return { ok: true };
}

// ---- helper permissions ----------------------------------------------------------------------------

export function setPerm(actor, target, input, hub) {
  need(perms(actor, target).grant, 'Admins and the owner can give extra powers to helpers they outrank.');
  const perm = String(input?.perm || '');
  if (!GRANTABLE_PERMS[perm]) throw new HttpError(400, 'Unknown permission.');
  const on = Boolean(input?.on);
  const next = new Set(target.perms);
  if (on) next.add(perm); else next.delete(perm);
  run('UPDATE users SET perms = ? WHERE id = ?', JSON.stringify([...next]), target.id);
  log(actor, target, on ? 'perm-grant' : 'perm-revoke', { perm: GRANTABLE_PERMS[perm] });
  notify(target.id, {
    kind: 'perm',
    title: on ? `You can now: ${GRANTABLE_PERMS[perm].toLowerCase()}` : `Permission removed: ${GRANTABLE_PERMS[perm].toLowerCase()}`,
    body: `Changed by ${actor.username}.`,
  }, hub);
  hub?.toUser(target.id, { t: 'refreshMe' });
  return { ok: true };
}

// ---- messages to the owner ---------------------------------------------------------------------

export function messageOwner(actor, input, hub) {
  need(modLevel(actor) >= 1, 'Only staff can message the owner from here.');
  const text = cleanText(input?.text, 1000).trim();
  if (text.length < 5) throw new HttpError(400, 'Write your message first.');
  const owners = all('SELECT id FROM users WHERE owner = 1').map((r) => r.id).filter((id) => id !== actor.id);
  if (!owners.length) throw new HttpError(404, "There's no owner to message right now.");
  for (const id of owners) {
    notify(id, { kind: 'staff-message', title: `Message from ${actor.username}`, body: text, link: `#/@/${encodeURIComponent(actor.username)}` }, hub);
  }
  return { ok: true };
}

export function ackWarnings(userId) {
  run('UPDATE warnings SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL', Date.now(), userId);
}

/** Public note for profiles: the category's formal notice, never the staff's written reason. */
export function publicStatus(u) {
  if (!isBanned(u)) return {};
  const cat = BAN_CATEGORIES[u.ban_category] || BAN_CATEGORIES.other;
  return { banned: { label: cat.label, notice: cat.notice, permanent: u.banned_until >= PERMANENT } };
}

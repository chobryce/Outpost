// Appeals. A muted player appeals from inside the site; a banned player can't sign in, so a
// sign-in attempt gives them a short-lived appeal pass instead. Staff who could have issued the
// punishment (helpers+ for mutes, admins+ for bans) can accept, deny, or push the appeal to
// automated review: a fixed, published rulebook, not an AI.
import { get, all, run } from './db.js';
import { HttpError, cleanText } from './util.js';
import { getUserById, userCard, isBanned, isMuted, modLevel, PERMANENT } from './users.js';
export { createAppealPass, userFromPass } from './users.js';
import { log } from './moderation.js';
import { pingStaff } from './staff.js';
import { BAN_CATEGORIES } from '../public/js/shared/constants.js';

const RETRY_AFTER_DECISION = 24 * 3600_000;
const MESSAGE_MAX = 1500;
const MIN_EXPLANATION = 25; // characters: "sorry" alone isn't an appeal

const levelNeeded = (kind) => (kind === 'ban' ? 2 : 1);

// ---- player side --------------------------------------------------------------------------------

function current(u, kind) {
  if (kind === 'ban') return isBanned(u) ? { until: u.banned_until, reason: u.ban_reason, category: u.ban_category } : null;
  return isMuted(u) ? { until: u.muted_until, reason: u.mute_reason } : null;
}

const latest = (userId, kind) => get('SELECT * FROM appeals WHERE user_id = ? AND kind = ? ORDER BY id DESC LIMIT 1', userId, kind);

function view(a) {
  return a ? {
    id: a.id, kind: a.kind, status: a.status, message: a.message, reply: a.reply, auto: Boolean(a.auto),
    escalated: Boolean(a.escalated), createdAt: a.created_at, decidedAt: a.decided_at,
  } : null;
}

/** What the punished player sees: the punishment, their last appeal, and whether they can send one. */
export function appealState(u, kind) {
  const p = current(u, kind);
  const last = latest(u.id, kind);
  let canAppeal = Boolean(p);
  let wait = 0;
  if (p && last) {
    if (last.status === 'open') canAppeal = false;
    else if (last.status !== 'accepted') {
      // Denied or shortened: one appeal per day, so a sentence can't be halved over and over.
      wait = Math.max(0, last.decided_at + RETRY_AFTER_DECISION - Date.now());
      canAppeal = wait === 0;
    }
  }
  return {
    username: u.username,
    kind,
    punishment: p ? {
      until: p.until, permanent: p.until >= PERMANENT, reason: p.reason,
      category: p.category ? BAN_CATEGORIES[p.category]?.label || '' : undefined,
    } : null,
    appeal: view(last),
    canAppeal,
    retryIn: wait,
  };
}

export function submitAppeal(u, kind, message, hub) {
  const st = appealState(u, kind);
  if (!st.punishment) throw new HttpError(400, `You're not ${kind === 'ban' ? 'banned' : 'muted'}, so there's nothing to appeal.`);
  if (!st.canAppeal) {
    throw new HttpError(409, st.appeal?.status === 'open'
      ? 'Your appeal is already waiting for review.'
      : 'You can appeal again 24 hours after your last appeal was decided.');
  }
  const text = cleanText(message, MESSAGE_MAX).trim();
  if (text.length < 10) throw new HttpError(400, 'Explain why the decision should change.');
  const p = current(u, kind);
  run(
    'INSERT INTO appeals (user_id, kind, message, punishment_until, punishment_reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    u.id, kind, text, p.until, p.reason || '', Date.now(),
  );
  pingStaff(hub, 'appeal');
  return appealState(getUserById(u.id), kind);
}


// ---- staff side ---------------------------------------------------------------------------------

function canHandle(actor, appeal, target) {
  return modLevel(actor) >= levelNeeded(appeal.kind) && actor.id !== target.id && modLevel(actor) > modLevel(target);
}

export function openCount(actor) {
  const lvl = modLevel(actor);
  if (lvl < 1) return 0;
  const kinds = lvl >= 2 ? ['ban', 'mute'] : ['mute'];
  return get(`SELECT COUNT(*) AS n FROM appeals WHERE status = 'open' AND kind IN (${kinds.map(() => '?').join(',')})`, ...kinds).n;
}

export function listAppeals(actor, status = 'open') {
  if (modLevel(actor) < 1) throw new HttpError(403, "You don't have permission to see appeals.");
  const rows = status === 'open'
    ? all("SELECT * FROM appeals WHERE status = 'open' ORDER BY escalated DESC, created_at LIMIT 100")
    : all("SELECT * FROM appeals WHERE status != 'open' ORDER BY decided_at DESC LIMIT 50");
  const out = [];
  for (const a of rows) {
    const target = getUserById(a.user_id);
    if (!target) continue;
    const handle = canHandle(actor, a, target);
    if (status === 'open' && !handle) continue;
    const live = current(target, a.kind);
    out.push({
      ...view(a),
      user: userCard(target),
      punishment: {
        until: a.punishment_until, permanent: a.punishment_until >= PERMANENT, reason: a.punishment_reason,
        stillActive: Boolean(live && live.until === a.punishment_until),
        category: a.kind === 'ban' && target.ban_category ? BAN_CATEGORIES[target.ban_category]?.label : undefined,
      },
      decidedBy: a.decided_by ? getUserById(a.decided_by)?.username || '' : '',
      canHandle: handle,
    });
  }
  return { appeals: out, open: openCount(actor) };
}

function loadOpen(actor, id) {
  const a = get('SELECT * FROM appeals WHERE id = ?', Number(id));
  if (!a) throw new HttpError(404, 'Appeal not found.');
  if (a.status !== 'open') throw new HttpError(409, 'That appeal has already been decided.');
  const target = getUserById(a.user_id);
  if (!target) throw new HttpError(404, 'That player no longer exists.');
  if (!canHandle(actor, a, target)) throw new HttpError(403, a.kind === 'ban' ? 'Only admins and the owner can decide ban appeals.' : "You can't decide this appeal.");
  return [a, target];
}

/** Apply an outcome: lift the punishment, shorten it, or leave it. */
function settle(actor, a, target, { status, reply, newUntil = null, auto = false }, hub) {
  const col = a.kind === 'ban' ? 'banned_until' : 'muted_until';
  const live = current(target, a.kind);
  const stillSame = live && live.until === a.punishment_until;
  if (stillSame && status === 'accepted') {
    run(`UPDATE users SET ${col} = 0, ${a.kind === 'ban' ? "ban_reason = '', ban_category = ''" : "mute_reason = ''"} WHERE id = ?`, target.id);
  } else if (stillSame && status === 'reduced' && newUntil) {
    run(`UPDATE users SET ${col} = ? WHERE id = ?`, newUntil, target.id);
  }
  run('UPDATE appeals SET status = ?, reply = ?, auto = ?, decided_by = ?, decided_at = ? WHERE id = ?',
    status, reply, auto ? 1 : 0, actor.id, Date.now(), a.id);
  log(actor, target, `appeal-${status}`, { kind: a.kind, auto, reply, ...(newUntil ? { newUntil: new Date(newUntil).toISOString() } : {}) });
  hub?.toUser(target.id, { t: 'appealResult', kind: a.kind, status, reply, auto });
  if (a.kind === 'mute') hub?.toUser(target.id, { t: 'refreshMe' });
  pingStaff(hub, 'appeal');
  return { status, reply };
}

export function decideAppeal(actor, id, input, hub) {
  const [a, target] = loadOpen(actor, id);
  const decision = String(input?.decision || '');
  if (!['accept', 'deny'].includes(decision)) throw new HttpError(400, 'Accept or deny the appeal.');
  const reply = cleanText(input?.reply, 500).replace(/\n+/g, ' ');
  return settle(actor, a, target, { status: decision === 'accept' ? 'accepted' : 'denied', reply }, hub);
}

/**
 * Automated review. The rules, in order:
 *  1. Permanent punishments always go back to a person.
 *  2. Appeals without a real explanation are denied.
 *  3. Repeat offenders (2+ earlier bans or mutes in 90 days, or 3+ warnings) are denied.
 *  4. If at least half the time has been served, the punishment is lifted.
 *  5. Otherwise the time left is cut in half.
 */
export function autoReview(actor, id, hub) {
  const [a, target] = loadOpen(actor, id);
  const now = Date.now();
  if (a.punishment_until >= PERMANENT) {
    run('UPDATE appeals SET escalated = 1 WHERE id = ?', a.id);
    pingStaff(hub, 'appeal');
    log(actor, target, 'appeal-escalated', { kind: a.kind });
    return { status: 'open', escalated: true, reply: 'Automated review handed this back: permanent punishments need a person to decide.' };
  }
  if (a.message.replace(/\s+/g, ' ').trim().length < MIN_EXPLANATION) {
    return settle(actor, a, target, { status: 'denied', auto: true, reply: 'Automated review: the appeal needs a proper explanation. You can appeal again in 24 hours.' }, hub);
  }
  const since = now - 90 * 86_400_000;
  const action = a.kind === 'ban' ? 'ban' : 'mute';
  const issued = all("SELECT created_at FROM mod_log WHERE target_id = ? AND action IN ('ban', 'mute') AND created_at > ? ORDER BY created_at DESC", target.id, since);
  const earlier = Math.max(0, issued.length - 1);
  const warnings = get('SELECT COUNT(*) AS n FROM warnings WHERE user_id = ?', target.id).n;
  if (earlier >= 2 || warnings >= 3) {
    return settle(actor, a, target, { status: 'denied', auto: true, reply: 'Automated review: repeat offences can\'t be lifted automatically. A staff member can still review it if you appeal again later.' }, hub);
  }
  const startRow = get('SELECT created_at FROM mod_log WHERE target_id = ? AND action = ? ORDER BY id DESC LIMIT 1', target.id, action);
  const start = Math.min(startRow?.created_at || a.created_at, a.created_at);
  const total = Math.max(1, a.punishment_until - start);
  const served = (now - start) / total;
  if (served >= 0.5) {
    return settle(actor, a, target, { status: 'accepted', auto: true, reply: 'Automated review: more than half of the time has been served with a clean record, so it has been lifted.' }, hub);
  }
  const newUntil = Math.max(now + 60_000, Math.round(now + (a.punishment_until - now) / 2));
  return settle(actor, a, target, { status: 'reduced', auto: true, newUntil, reply: 'Automated review: first offence, so the time left has been cut in half.' }, hub);
}

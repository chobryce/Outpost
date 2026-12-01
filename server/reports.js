// Player reports. Anyone can report anyone (staff and the owner included), from a profile or a
// game. A report goes to staff who outrank the reported player; reports about the owner or an
// admin reach the owner. The reporter hears back when it's closed.
import { all, get, run } from './db.js';
import { HttpError, cleanText, safeJson } from './util.js';
import { getUserById, userCard, isOwner, modLevel } from './users.js';
import { log } from './moderation.js';
import { notify } from './notices.js';
import { pingStaff } from './staff.js';
import { REPORT_CATEGORIES, REPORT_OUTCOMES } from '../public/js/shared/constants.js';

const DETAILS_MIN = 10;
const DETAILS_MAX = 1000;

export const canHandleReport = (actor, target) => modLevel(actor) >= 1 && (isOwner(actor) || modLevel(actor) > modLevel(target));

export function createReport(reporter, target, input, hub) {
  if (reporter.id === target.id) throw new HttpError(400, "You can't report yourself.");
  const category = String(input?.category || '');
  if (!REPORT_CATEGORIES[category]) throw new HttpError(400, 'Pick what the report is about.');
  const details = cleanText(input?.details, DETAILS_MAX).trim();
  if (details.length < DETAILS_MIN) throw new HttpError(400, 'Describe what happened in a sentence or two.');
  if (get("SELECT 1 FROM reports WHERE reporter_id = ? AND target_id = ? AND status = 'open'", reporter.id, target.id)) {
    throw new HttpError(409, `You've already reported ${target.username}. Staff will look at it.`);
  }

  // Attach the game, and its chat as evidence, when the reporter played in it.
  let gameId = null;
  let evidence = [];
  const gid = String(input?.gameId || '').slice(0, 20);
  if (gid) {
    const live = hub?.games.get(gid);
    const row = live ? { white_id: live.white, black_id: live.black } : get('SELECT white_id, black_id FROM games WHERE id = ?', gid);
    if (row && [row.white_id, row.black_id].includes(reporter.id)) {
      gameId = gid;
      if (live) evidence = live.chat.slice(-40).map((l) => ({ u: l.u, text: l.text, ts: l.ts }));
    }
  }

  run('INSERT INTO reports (reporter_id, target_id, category, details, game_id, evidence, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    reporter.id, target.id, category, details, gameId, JSON.stringify(evidence), Date.now());
  pingStaff(hub, 'report');
  return { ok: true };
}

export function reportCount(actor) {
  if (modLevel(actor) < 1) return 0;
  return all("SELECT target_id FROM reports WHERE status = 'open'").filter((r) => {
    const t = getUserById(r.target_id);
    return t && canHandleReport(actor, t);
  }).length;
}

export function listReports(actor, status = 'open') {
  if (modLevel(actor) < 1) throw new HttpError(403, 'Only staff can see reports.');
  const rows = status === 'open'
    ? all("SELECT * FROM reports WHERE status = 'open' ORDER BY created_at LIMIT 200")
    : all("SELECT * FROM reports WHERE status != 'open' ORDER BY handled_at DESC LIMIT 50");
  const openAbout = new Map(all("SELECT target_id, COUNT(*) AS n FROM reports WHERE status = 'open' GROUP BY target_id").map((r) => [r.target_id, r.n]));
  const out = [];
  for (const r of rows) {
    const target = getUserById(r.target_id);
    if (!target || !canHandleReport(actor, target)) continue;
    const reporter = r.reporter_id ? getUserById(r.reporter_id) : null;
    out.push({
      id: r.id, status: r.status, category: REPORT_CATEGORIES[r.category] || r.category, details: r.details,
      gameId: r.game_id, evidence: safeJson(r.evidence, []), note: r.note,
      createdAt: r.created_at, handledAt: r.handled_at,
      handledBy: r.handled_by ? getUserById(r.handled_by)?.username || '' : '',
      outcome: REPORT_OUTCOMES[r.status]?.label || '',
      user: userCard(target), reporter: reporter ? userCard(reporter) : null,
      openAboutUser: openAbout.get(r.target_id) || 0,
      selfReport: target.id === actor.id,
    });
  }
  return { reports: out };
}

export function resolveReport(actor, id, input, hub) {
  const r = get('SELECT * FROM reports WHERE id = ?', Number(id));
  if (!r) throw new HttpError(404, 'Report not found.');
  if (r.status !== 'open') throw new HttpError(409, 'That report has already been closed.');
  const target = getUserById(r.target_id);
  if (!target) throw new HttpError(404, 'That player no longer exists.');
  if (!canHandleReport(actor, target)) throw new HttpError(403, "You can't handle reports about this player.");
  const outcome = String(input?.outcome || '');
  if (!REPORT_OUTCOMES[outcome]) throw new HttpError(400, 'Pick an outcome.');
  const note = cleanText(input?.note, 300).replace(/\n+/g, ' ');
  run('UPDATE reports SET status = ?, note = ?, handled_by = ?, handled_at = ? WHERE id = ?', outcome, note, actor.id, Date.now(), r.id);
  log(actor, target, 'report-closed', { outcome: REPORT_OUTCOMES[outcome].label, category: REPORT_CATEGORIES[r.category] || r.category });
  if (r.reporter_id && getUserById(r.reporter_id)) {
    notify(r.reporter_id, {
      kind: 'report',
      title: `Your report about ${target.username}: ${REPORT_OUTCOMES[outcome].label.toLowerCase()}`,
      body: `${REPORT_OUTCOMES[outcome].reporter}${note ? ` Note from staff: ${note}` : ''}`,
    }, hub);
  }
  pingStaff(hub, 'report');
  return { ok: true };
}

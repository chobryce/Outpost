// Automated messages to a player (their Inbox). Delivered live if they're online, and kept
// for the next visit if not, which matters for banned players who get unbanned.
import { all, get, run } from './db.js';
import { cleanText } from './util.js';

export function notify(userId, { kind, title, body = '', link = '' }, hub) {
  const now = Date.now();
  const r = run(
    'INSERT INTO notices (user_id, kind, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    userId, kind, cleanText(title, 160), cleanText(body, 1200), String(link || '').slice(0, 200), now,
  );
  // Keep the inbox small: the newest 200 per player.
  run('DELETE FROM notices WHERE user_id = ? AND id NOT IN (SELECT id FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 200)', userId, userId);
  hub?.toUser(userId, { t: 'notice', notice: { id: Number(r.lastInsertRowid), kind, title, body, link, createdAt: now, seen: false }, unread: unreadNotices(userId) });
}

export const unreadNotices = (userId) => get('SELECT COUNT(*) AS n FROM notices WHERE user_id = ? AND seen_at IS NULL', userId).n;

export function listNotices(userId) {
  return all('SELECT id, kind, title, body, link, created_at AS createdAt, seen_at AS seenAt FROM notices WHERE user_id = ? ORDER BY id DESC LIMIT 100', userId)
    .map((n) => ({ ...n, seen: Boolean(n.seenAt) }));
}

export function markNoticesRead(userId) {
  run('UPDATE notices SET seen_at = ? WHERE user_id = ? AND seen_at IS NULL', Date.now(), userId);
}

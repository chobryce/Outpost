// Who's on staff, what's waiting for each of them, and a live nudge when something new arrives.
import { all } from './db.js';
import { getUserById, modLevel } from './users.js';
import { openCount } from './appeals.js';
import { reportCount } from './reports.js';
import { requestCount } from './moderation.js';

export function staffMembers() {
  return all("SELECT id FROM users WHERE owner = 1 OR role IN ('admin', 'helper')")
    .map((r) => getUserById(r.id))
    .filter((u) => modLevel(u) >= 1);
}

/** Open items this staff member can act on. */
export function staffCounts(u) {
  if (modLevel(u) < 1) return null;
  return { reports: reportCount(u), appeals: openCount(u), requests: requestCount(u) };
}

/** Tell every online staff member their new counts; `kind` says what changed. */
export function pingStaff(hub, kind) {
  if (!hub) return;
  for (const u of staffMembers()) {
    if (hub.isOnline(u.id)) hub.toUser(u.id, { t: 'staffNew', kind, counts: staffCounts(u) });
  }
}

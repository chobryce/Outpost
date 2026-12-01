// List accounts with their ids, so an owner can be set with OWNER_USER_IDS if needed.
// Usage: npm run users            (everyone, newest first)
//        npm run users -- bryce    (names containing "bryce")
import { all } from '../server/db.js';

const q = (process.argv[2] || '').toLowerCase();
const rows = all(`
  SELECT u.id, u.username, u.owner, u.role, u.created_at,
         (SELECT group_concat(provider, ', ') FROM identities i WHERE i.user_id = u.id) AS sign_in
  FROM users u ORDER BY u.created_at DESC LIMIT 200`)
  .filter((r) => !q || r.username.toLowerCase().includes(q));
if (!rows.length) console.log(q ? `No usernames contain "${q}".` : 'No accounts yet.');
for (const r of rows) {
  const rank = r.owner ? 'owner' : r.role || '-';
  console.log(`${r.username.padEnd(22)} id ${r.id}   rank ${rank.padEnd(7)} signs in with ${r.sign_in || '-'}`);
}

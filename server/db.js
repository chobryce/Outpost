import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataDir, 'outpost.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;

CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  username            TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name        TEXT NOT NULL DEFAULT '',
  bio                 TEXT NOT NULL DEFAULT '',
  country             TEXT NOT NULL DEFAULT '',
  location            TEXT NOT NULL DEFAULT '',
  avatar              TEXT NOT NULL DEFAULT '',
  settings            TEXT NOT NULL DEFAULT '{}',
  ratings             TEXT NOT NULL DEFAULT '{}',
  stats               TEXT NOT NULL DEFAULT '{}',
  totp_secret         TEXT,
  totp_pending        TEXT,
  totp_enabled        INTEGER NOT NULL DEFAULT 0,
  totp_last           INTEGER NOT NULL DEFAULT 0,
  backup_codes        TEXT NOT NULL DEFAULT '[]',
  created_at          INTEGER NOT NULL,
  last_seen           INTEGER NOT NULL,
  username_changed_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS identities (
  provider   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  handle     TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_identities_user ON identities(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_ok     INTEGER NOT NULL DEFAULT 1,
  provider   TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS games (
  id           TEXT PRIMARY KEY,
  white_id     TEXT NOT NULL,
  black_id     TEXT NOT NULL,
  initial      INTEGER,
  increment    INTEGER NOT NULL DEFAULT 0,
  rated        INTEGER NOT NULL DEFAULT 0,
  speed        TEXT NOT NULL,
  status       TEXT NOT NULL,
  result       TEXT NOT NULL DEFAULT '*',
  winner       TEXT,
  termination  TEXT,
  moves        TEXT NOT NULL DEFAULT '',
  clock_log    TEXT NOT NULL DEFAULT '[]',
  white_ms     INTEGER,
  black_ms     INTEGER,
  white_rating INTEGER,
  black_rating INTEGER,
  white_diff   INTEGER,
  black_diff   INTEGER,
  created_at   INTEGER NOT NULL,
  ended_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_games_white ON games(white_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_black ON games(black_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_games_status ON games(status);

CREATE TABLE IF NOT EXISTS relations (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,              -- 'friend' | 'request' | 'block'
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, other_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_relations_other ON relations(other_id, kind);

CREATE TABLE IF NOT EXISTS warnings (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  by_id      TEXT,
  reason     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  seen_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_warnings_user ON warnings(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS mod_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   TEXT,
  target_id  TEXT NOT NULL,
  action     TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mod_log_target ON mod_log(target_id, created_at DESC);

CREATE TABLE IF NOT EXISTS appeals (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL,                 -- 'ban' | 'mute'
  message           TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open',  -- open | accepted | reduced | denied
  punishment_until  INTEGER NOT NULL,
  punishment_reason TEXT NOT NULL DEFAULT '',
  escalated         INTEGER NOT NULL DEFAULT 0,    -- automated review handed it back to a person
  auto              INTEGER NOT NULL DEFAULT 0,    -- decided by automated review
  decided_by        TEXT,
  decided_at        INTEGER,
  reply             TEXT NOT NULL DEFAULT '',
  created_at        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status, created_at);
CREATE INDEX IF NOT EXISTS idx_appeals_user ON appeals(user_id, created_at DESC);

-- Player reports. Anyone can report anyone; staff who outrank the target (or the owner) handle them.
CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  target_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  details     TEXT NOT NULL,
  game_id     TEXT,
  evidence    TEXT NOT NULL DEFAULT '[]',          -- chat lines from the game, if any
  status      TEXT NOT NULL DEFAULT 'open',        -- open | actioned | noviolation | duplicate
  handled_by  TEXT,
  handled_at  INTEGER,
  note        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);

-- Helpers without the unban permission ask an admin or the owner to approve an unban.
CREATE TABLE IF NOT EXISTS unban_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  requester_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  target_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL DEFAULT 'ban',
  reason       TEXT NOT NULL,
  note         TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open',       -- open | approved | denied
  decided_by   TEXT,
  decided_at   INTEGER,
  reply        TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_unban_requests_status ON unban_requests(status, created_at);

-- Automated messages to a player: unbanned, unmuted, report outcomes, permissions, staff notes.
CREATE TABLE IF NOT EXISTS notices (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  seen_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notices_user ON notices(user_id, id DESC);

-- Banned players can't sign in, so a sign-in attempt hands them a short-lived appeal pass instead.
CREATE TABLE IF NOT EXISTS appeal_tokens (
  id         TEXT PRIMARY KEY,                     -- sha256 of the token
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
`);

// Columns added after the first release. SQLite has no ADD COLUMN IF NOT EXISTS, so check first.
const userColumns = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
for (const [name, def] of [
  ['owner', 'INTEGER NOT NULL DEFAULT 0'],
  ['role', "TEXT NOT NULL DEFAULT ''"],
  ['title', "TEXT NOT NULL DEFAULT ''"],
  ['banned_until', 'INTEGER NOT NULL DEFAULT 0'],
  ['ban_reason', "TEXT NOT NULL DEFAULT ''"],
  ['ban_category', "TEXT NOT NULL DEFAULT ''"],
  ['muted_until', 'INTEGER NOT NULL DEFAULT 0'],
  ['mute_reason', "TEXT NOT NULL DEFAULT ''"],
  ['perms', "TEXT NOT NULL DEFAULT '[]'"],
]) {
  if (!userColumns.has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${def}`);
}

const statements = new Map();
function stmt(sql) {
  let s = statements.get(sql);
  if (!s) { s = db.prepare(sql); statements.set(sql, s); }
  return s;
}

export const get = (sql, ...params) => stmt(sql).get(...params);
export const all = (sql, ...params) => stmt(sql).all(...params);
export const run = (sql, ...params) => stmt(sql).run(...params);

export function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Housekeeping: drop expired sessions on boot and hourly.
const sweep = () => {
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('DELETE FROM appeal_tokens WHERE expires_at < ?', Date.now());
};
sweep();
setInterval(sweep, 3600_000).unref();

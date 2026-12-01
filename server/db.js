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
`);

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
const sweep = () => run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
sweep();
setInterval(sweep, 3600_000).unref();

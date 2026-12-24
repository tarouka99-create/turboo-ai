/**
 * Storage layer: a single SQLite database (Node's built-in `node:sqlite`).
 *
 * Tables
 *   users      — account, scrypt password hash, role, disabled flag
 *   sessions   — hashed session tokens with expiry
 *   providers  — per-user provider rows; the API key is stored encrypted
 *   settings   — per-user preferences (group mode, default provider)
 *   meta       — site-wide switches (site closed, signup open)
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = process.env.TURBOO_DATA_DIR || path.join(import.meta.dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

export const db = new DatabaseSync(path.join(DATA_DIR, 'turboo.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass       TEXT NOT NULL,
    role       TEXT NOT NULL DEFAULT 'user',
    disabled   INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    ip         TEXT,
    ua         TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS providers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    format     TEXT NOT NULL,
    base_url   TEXT NOT NULL,
    api_key    TEXT NOT NULL,
    models     TEXT NOT NULL DEFAULT '[]',
    enabled    INTEGER NOT NULL DEFAULT 1,
    is_primary INTEGER NOT NULL DEFAULT 0,
    sort       INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_providers_user ON providers(user_id);

  CREATE TABLE IF NOT EXISTS settings (
    user_id             INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    group_mode          INTEGER NOT NULL DEFAULT 0,
    default_provider_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS usage (
    user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    tokens_in      INTEGER NOT NULL DEFAULT 0,
    tokens_out     INTEGER NOT NULL DEFAULT 0,
    chats          INTEGER NOT NULL DEFAULT 0,
    active_seconds INTEGER NOT NULL DEFAULT 0,
    first_at       INTEGER,
    last_at        INTEGER
  );
`);

// --- migrations (idempotent) ---
// Email verification + password reset columns. Added once, and accounts that
// already existed before this feature stay verified.
{
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('verified')) {
    db.exec('ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0');
    db.exec('ALTER TABLE users ADD COLUMN verify_code TEXT');
    db.exec('ALTER TABLE users ADD COLUMN verify_expires INTEGER');
    db.exec('ALTER TABLE users ADD COLUMN reset_code TEXT');
    db.exec('ALTER TABLE users ADD COLUMN reset_expires INTEGER');
    db.prepare('UPDATE users SET verified = 1').run();
  }
}
// Per-provider reasoning effort: '', 'low', 'medium' or 'high'.
try {
  db.exec("ALTER TABLE providers ADD COLUMN thinking TEXT NOT NULL DEFAULT ''");
} catch {
  /* column already exists */
}

// ---------- meta switches ----------

export function getMeta(key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}

export function setMeta(key, value) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

/** Site-wide state, created with sane defaults on first read. */
export function siteState() {
  return {
    siteClosed: Boolean(getMeta('site_closed', false)),
    signupOpen: Boolean(getMeta('signup_open', true)),
  };
}

export function setSiteState({ siteClosed, signupOpen }) {
  if (typeof siteClosed === 'boolean') setMeta('site_closed', siteClosed);
  if (typeof signupOpen === 'boolean') setMeta('signup_open', signupOpen);
  return siteState();
}

// ---------- maintenance ----------

/** Delete expired sessions. Called opportunistically, never on a request path. */
export function pruneSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

/** Count users for the admin panel. */
export function userStats() {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  const providers = db.prepare('SELECT COUNT(*) AS n FROM providers').get().n;
  const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?').get(Date.now()).n;
  return { users, providers, sessions };
}

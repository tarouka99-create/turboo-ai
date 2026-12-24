/**
 * Cryptography helpers: provider-key encryption at rest, password hashing,
 * session tokens.
 *
 * Provider API keys are the most sensitive thing this server holds, so they are
 * encrypted with AES-256-GCM under a master key that never leaves the server.
 * Passwords are hashed with scrypt and a per-user salt.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = process.env.TURBOO_DATA_DIR || path.join(import.meta.dirname, 'data');
const KEY_FILE = path.join(DATA_DIR, 'master.key');

let cachedKey = null;

/** Load the 32-byte master key from the environment or the key file. */
export function masterKey() {
  if (cachedKey) return cachedKey;

  const fromEnv = process.env.TURBOO_MASTER_KEY;
  if (fromEnv) {
    const raw = /^[0-9a-fA-F]{64}$/.test(fromEnv) ? Buffer.from(fromEnv, 'hex') : Buffer.from(fromEnv, 'base64');
    if (raw.length !== 32) throw new Error('TURBOO_MASTER_KEY must decode to 32 bytes');
    cachedKey = raw;
    return cachedKey;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try {
    cachedKey = fs.readFileSync(KEY_FILE);
    if (cachedKey.length !== 32) throw new Error('master.key is corrupt');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    cachedKey = crypto.randomBytes(32);
    fs.writeFileSync(KEY_FILE, cachedKey, { mode: 0o600 });
    // eslint-disable-next-line no-console
    console.log('[turboo] generated a new master key at ' + KEY_FILE);
  }
  return cachedKey;
}

/** Encrypt a secret for storage. Format: `v1.<iv>.<tag>.<ciphertext>` (base64url). */
export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

/** Decrypt a stored secret. Returns '' when the value is missing or unreadable. */
export function decryptSecret(stored) {
  if (!stored || typeof stored !== 'string') return '';
  const parts = stored.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return '';
  try {
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ct = Buffer.from(parts[3], 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/** Show only the tail of a key so the UI can identify it without leaking it. */
export function maskSecret(secret) {
  if (!secret) return '';
  const s = String(secret);
  if (s.length <= 4) return '••••';
  return '••••' + s.slice(-4);
}

// ---------- passwords ----------

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

/** Hash a password as `scrypt$N$r$p$salt$hash` (salt and hash base64url). */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return ['scrypt', SCRYPT_N, SCRYPT_R, SCRYPT_P, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

/** Constant-time password verification against a stored hash. */
export function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const salt = Buffer.from(saltB64, 'base64url');
  const expected = Buffer.from(hashB64, 'base64url');
  let actual;
  try {
    actual = crypto.scryptSync(String(password), salt, expected.length, {
      N: Number(n), r: Number(r), p: Number(p),
    });
  } catch {
    return false;
  }
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

// ---------- tokens ----------

/** A fresh opaque session token (returned to the client once, never stored raw). */
export function newToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Hash a session token for storage, so a database leak cannot replay sessions. */
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Constant-time string comparison. */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

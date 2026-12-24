/**
 * Accounts, sessions and brute-force protection.
 *
 * - Passwords are hashed with scrypt (see crypto.js).
 * - Sessions are opaque random tokens; only their SHA-256 hash is stored.
 * - The first account to register becomes the admin; ADMIN_EMAIL also promotes.
 */
import { db, siteState } from './db.js';
import { randomInt, createHash } from 'node:crypto';
import { hashPassword, verifyPassword, newToken, hashToken } from './crypto.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const MAX_PROVIDERS = 6;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export class AppError extends Error {
  constructor(code, status = 400, message) {
    super(message || code);
    this.code = code;
    this.status = status;
  }
}

/** Shape a user row for the client (never includes the password hash). */
export function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, role: row.role, disabled: Boolean(row.disabled), verified: Boolean(row.verified) };
}

// ---------- e-mail codes ----------

const CODE_TTL_MS = 15 * 60 * 1000;

function hashCode(email, code) {
  return createHash('sha256').update(email + ':' + String(code).trim()).digest('hex');
}

function freshCode() {
  return String(randomInt(100000, 1000000));
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

// ---------- rate limiting ----------

const buckets = new Map();

/** Simple sliding-window limiter. Returns true when the call is allowed. */
export function allow(key, max, windowMs) {
  const now = Date.now();
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return false;
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return true;
}

// ---------- sessions ----------

export function createSession(userId, ip, ua) {
  const token = newToken();
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, ua) VALUES (?, ?, ?, ?, ?, ?)')
    .run(hashToken(token), userId, now, now + SESSION_TTL_MS, String(ip || '').slice(0, 64), String(ua || '').slice(0, 300));
  return token;
}

/** Resolve the user behind a session token, or null. */
export function userFromToken(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.* FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).get(hashToken(token), Date.now());
  if (!row || row.disabled) return null;
  return row;
}

export function destroySession(token) {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function destroyUserSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

// ---------- signup / login ----------

function adminEmail() {
  return normalizeEmail(process.env.ADMIN_EMAIL || '');
}

export function signup({ email, password, ip, ua }) {
  const state = siteState();
  if (state.siteClosed) throw new AppError('site_closed', 503, 'الموقع مغلق مؤقتاً');
  if (!state.signupOpen) throw new AppError('signup_closed', 403, 'التسجيل مغلق حالياً');

  const mail = normalizeEmail(email);
  if (!EMAIL_RE.test(mail) || mail.length > 254) throw new AppError('bad_email', 400, 'البريد الإلكتروني غير صالح');
  if (typeof password !== 'string' || password.length < 8) throw new AppError('weak_password', 400, 'كلمة المرور 8 أحرف على الأقل');
  if (password.length > 200) throw new AppError('weak_password', 400, 'كلمة المرور طويلة جداً');

  if (db.prepare('SELECT id FROM users WHERE email = ?').get(mail)) {
    throw new AppError('email_taken', 409, 'هذا الإيميل مسجّل مسبقاً');
  }

  const isFirst = db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0;
  const role = isFirst || (adminEmail() && mail === adminEmail()) ? 'admin' : 'user';

  const info = db.prepare('INSERT INTO users (email, pass, role, verified, created_at) VALUES (?, ?, ?, 0, ?)')
    .run(mail, hashPassword(password), role, Date.now());

  const id = Number(info.lastInsertRowid);
  db.prepare('INSERT OR IGNORE INTO settings (user_id, group_mode, default_provider_id) VALUES (?, 0, NULL)').run(id);

  const code = freshCode();
  db.prepare('UPDATE users SET verify_code = ?, verify_expires = ? WHERE id = ?')
    .run(hashCode(mail, code), Date.now() + CODE_TTL_MS, id);

  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  // no session yet: the address must be confirmed first
  return { user: publicUser(row), code };
}

/** New verification code for an existing, still-unverified account. */
export function issueVerification(email) {
  const mail = normalizeEmail(email);
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (!row) return null;
  if (row.verified) return { user: publicUser(row), code: null };
  const code = freshCode();
  db.prepare('UPDATE users SET verify_code = ?, verify_expires = ? WHERE id = ?')
    .run(hashCode(mail, code), Date.now() + CODE_TTL_MS, row.id);
  return { user: publicUser(row), code };
}

/** Confirm the address with the mailed code and start the session. */
export function confirmVerification({ email, code, ip, ua }) {
  const mail = normalizeEmail(email);
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (!row) throw new AppError('bad_code', 400, 'الرمز غير صحيح');

  if (!row.verified) {
    if (!row.verify_expires || row.verify_expires < Date.now()) {
      throw new AppError('code_expired', 400, 'انتهت صلاحية الرمز — اطلب رمزاً جديداً');
    }
    if (!code || hashCode(mail, code) !== row.verify_code) {
      throw new AppError('bad_code', 400, 'الرمز غير صحيح');
    }
    db.prepare('UPDATE users SET verified = 1, verify_code = NULL, verify_expires = NULL WHERE id = ?').run(row.id);
    row.verified = 1;
  }

  const token = createSession(row.id, ip, ua);
  return { user: publicUser(row), token };
}

/** Change the password of a signed-in account (needs the current one). */
export function changePassword({ userId, currentPassword, newPassword, ip, ua }) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!row) throw new AppError('unauthorized', 401, 'يجب تسجيل الدخول');
  if (!verifyPassword(String(currentPassword || ''), row.pass)) {
    throw new AppError('bad_password', 400, 'كلمة المرور الحالية غير صحيحة');
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8) {
    throw new AppError('weak_password', 400, 'كلمة المرور 8 أحرف على الأقل');
  }
  if (newPassword === currentPassword) {
    throw new AppError('same_password', 400, 'الكلمة الجديدة مطابقة للحالية');
  }
  db.prepare('UPDATE users SET pass = ? WHERE id = ?').run(hashPassword(newPassword), userId);
  destroyUserSessions(userId);
  return createSession(userId, ip, ua);
}

/** Create a reset code. Returns null when the address is unknown (no enumeration). */
export function startReset(email) {
  const mail = normalizeEmail(email);
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (!row || row.disabled) return null;
  const code = freshCode();
  db.prepare('UPDATE users SET reset_code = ?, reset_expires = ? WHERE id = ?')
    .run(hashCode(mail, code), Date.now() + CODE_TTL_MS, row.id);
  return { user: publicUser(row), code };
}

/** Set a new password with the mailed reset code. */
export function finishReset({ email, code, password, ip, ua }) {
  const mail = normalizeEmail(email);
  if (typeof password !== 'string' || password.length < 8) {
    throw new AppError('weak_password', 400, 'كلمة المرور 8 أحرف على الأقل');
  }
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (!row) throw new AppError('bad_code', 400, 'الرمز غير صحيح');
  if (!row.reset_expires || row.reset_expires < Date.now()) {
    throw new AppError('code_expired', 400, 'انتهت صلاحية الرمز — أعد المحاولة');
  }
  if (!code || hashCode(mail, code) !== row.reset_code) {
    throw new AppError('bad_code', 400, 'الرمز غير صحيح');
  }

  db.prepare('UPDATE users SET pass = ?, verified = 1, reset_code = NULL, reset_expires = NULL WHERE id = ?')
    .run(hashPassword(password), row.id);
  destroyUserSessions(row.id);
  const token = createSession(row.id, ip, ua);
  return { user: publicUser(row), token };
}

export function login({ email, password, ip, ua }) {
  const state = siteState();
  if (state.siteClosed) throw new AppError('site_closed', 503, 'الموقع مغلق مؤقتاً');

  const mail = normalizeEmail(email);
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);

  // Always run a verification so a missing account and a wrong password take
  // about the same time (no user enumeration by timing).
  const stored = row ? row.pass : 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const ok = verifyPassword(password || '', stored);

  if (!row || !ok) throw new AppError('bad_credentials', 401, 'الإيميل أو كلمة المرور غير صحيحة');
  if (row.disabled) throw new AppError('disabled', 403, 'هذا الحساب معطّل');
  if (!row.verified) throw new AppError('unverified', 403, 'أكّد إيميلك أولاً بالرمز المُرسل إليه');

  const token = createSession(row.id, ip, ua);
  return { user: publicUser(row), token };
}

export { MAX_PROVIDERS, SESSION_TTL_MS };

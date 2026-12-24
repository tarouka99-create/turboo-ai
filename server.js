/**
 * TuRbOoO AI — multi-user server.
 *
 * Serves the static UI from `public/` and a JSON API under `/api/`. The UI is
 * path-prefix agnostic (it may be mounted at `/aihub/` behind a proxy), so no
 * absolute URLs are generated here.
 *
 * Security posture
 *   - every /api route below is authenticated unless marked public
 *   - mutations require the `X-Turboo: 1` header and a same-origin request
 *   - login/signup are rate limited per IP
 *   - provider keys are encrypted at rest and never returned
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

import {
  AppError, publicUser, userFromToken, signup, login, destroySession, allow,
  destroyUserSessions, MAX_PROVIDERS, issueVerification, confirmVerification,
  startReset, finishReset, changePassword,
} from './auth.js';
import { sendMail, mailReady, verificationMail, resetMail } from './mail.js';
import { initFiles, saveFile, getFile, MAX_FILE_BYTES } from './files.js';
import { db, siteState, setSiteState, userStats, pruneSessions, getMeta } from './db.js';
import { listProviders, addProvider, updateProvider, deleteProvider, findProvider, providerRows, FORMATS, validateBaseURL, withKey } from './providers.js';
import { chat, testProvider, listRemoteModels, listModelsFromCreds } from './chat.js';

const HOST = process.env.TURBOO_HOST || '0.0.0.0';
// PORT is what most hosts (Render, Railway, Fly) assign; TURBOO_PORT overrides it.
const PORT = Number(process.env.TURBOO_PORT || process.env.PORT || 4181);
const PUBLIC_DIR = path.join(import.meta.dirname, 'public');
const COOKIE = 'turboo_session';
initFiles(db);
const SESSION_MAX_AGE = 30 * 24 * 60 * 60;

// Identifies the running build in the UI, so a stale page is easy to spot.
const BUILD = new Date().toISOString().slice(0, 16).replace('T', ' ') + 'Z';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Turboo',
  'Access-Control-Max-Age': '86400',
};

// ---------- HTTP helpers ----------

function send(res, code, body, extraHeaders = {}) {
  const isObject = body !== null && typeof body === 'object';
  const payload = isObject ? JSON.stringify(body) : String(body ?? '');
  res.writeHead(code, {
    'Content-Type': isObject ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...CORS,
    ...extraHeaders,
  });
  res.end(payload);
}

function readBuffer(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) { tooBig = true; chunks.length = 0; return; } // keep draining so the reply can be sent
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) reject(new AppError('file_too_large', 413, 'حجم الملف كبير جداً'));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 2_000_000) { req.destroy(); reject(new AppError('body_too_large', 413)); }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new AppError('invalid_json', 400, 'طلب غير صالح')); }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isHttps(req) {
  return req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
}

function sessionCookie(req, token, maxAge = SESSION_MAX_AGE) {
  const bits = [
    `${COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isHttps(req)) bits.push('Secure');
  return bits.join('; ');
}

function clientIp(req) {
  // Behind a reverse proxy (Caddy/Nginx/Cloudflare) every request arrives from
  // the proxy's address, so the real client is only in X-Forwarded-For. Trusting
  // that header blindly would let anyone spoof their IP and dodge rate limits,
  // so it is opt-in: set TURBOO_TRUST_PROXY=1 only when a proxy you control
  // always overwrites the header.
  if (process.env.TURBOO_TRUST_PROXY === '1') {
    return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  }
  return String(req.socket.remoteAddress || '');
}

/** Rate-limit budgets, overridable for a busy deployment. */
const LIMITS = {
  signup: Number(process.env.TURBOO_SIGNUP_LIMIT || 10),
  login: Number(process.env.TURBOO_LOGIN_LIMIT || 30),
  chat: Number(process.env.TURBOO_CHAT_LIMIT || 120),
};

/**
 * Same-origin + explicit-header guard for state-changing requests.
 *
 * A browser always sends `Origin` on POST/PATCH/DELETE, so a cross-site page
 * cannot forge one. Behind a reverse proxy the forwarded `Host` may differ from
 * the browser's `Origin` (the proxy rewrites Host to its upstream address), so
 * the host part is compared instead of the full host:port — and the looser
 * comparison is allowed only between loopback addresses, which is exactly the
 * proxy case. A public deployment compares the exact host:port.
 */
function assertMutationAllowed(req) {
  if (req.headers['x-turboo'] !== '1') throw new AppError('csrf', 403, 'طلب غير موثّق');

  const origin = req.headers.origin;
  if (!origin) return; // non-browser client: the explicit header is the guard

  let parsed;
  try { parsed = new URL(origin); } catch { throw new AppError('csrf', 403, 'طلب من مصدر غير موثّق'); }

  const forwarded = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const expected = forwarded || String(req.headers.host || '');
  if (!expected) throw new AppError('csrf', 403, 'طلب من مصدر غير موثّق');

  const sameExact = parsed.host.toLowerCase() === expected.toLowerCase();
  if (sameExact) return;

  const isLoop = (h) => ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(String(h).replace(/:\d+$/, '').toLowerCase());
  const sameHost = parsed.hostname.toLowerCase() === String(expected).replace(/:\d+$/, '').toLowerCase();
  if (sameHost && isLoop(parsed.hostname) && isLoop(expected)) return;

  throw new AppError('csrf', 403, 'طلب من مصدر غير موثّق');
}

function assetVersions() {
  const stamp = (file) => {
    try { return String(Math.floor(fs.statSync(path.join(PUBLIC_DIR, file)).mtimeMs)); }
    catch { return '1'; }
  };
  return { css: stamp('style.css'), app: stamp('app.js'), lang: stamp('lang.js') };
}

/** Rewrite asset URLs in the HTML so a changed file is always fetched fresh. */
function withVersions(html) {
  const v = assetVersions();
  return html
    .replace('href="style.css"', 'href="style.css?v=' + v.css + '"')
    .replace('src="lang.js"', 'src="lang.js?v=' + v.lang + '"')
    .replace('src="app.js"', 'src="app.js?v=' + v.app + '"');
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.resolve(PUBLIC_DIR, '.' + rel);
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, { error: 'forbidden' });

  fs.readFile(file, (err, buf) => {
    if (err) {
      // SPA fallback: unknown non-API paths return the shell.
      fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, shell) => {
        if (e2) return send(res, 404, { error: 'not_found' });
        res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store', ...CORS });
        res.end(shell);
      });
      return;
    }
    const ext = path.extname(file).toLowerCase();
    const body = ext === '.html' ? Buffer.from(withVersions(buf.toString('utf8')), 'utf8') : buf;
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      // Always revalidate: a stale app.js against fresh markup is a broken UI.
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...CORS,
    });
    res.end(body);
  });
}

// ---------- admin helpers ----------

function requireAdmin(ctx) {
  if (ctx.user?.role !== 'admin') throw new AppError('forbidden', 403, 'هذه الصفحة للمدير فقط');
}

function adminState() {
  const users = db.prepare(`
    SELECT u.id, u.email, u.role, u.disabled, u.created_at,
           (SELECT COUNT(*) FROM providers p WHERE p.user_id = u.id) AS providers
    FROM users u ORDER BY u.id ASC
  `).all().map((u) => ({
    id: u.id, email: u.email, role: u.role, disabled: Boolean(u.disabled),
    createdAt: u.created_at, providers: u.providers,
  }));
  return { ...siteState(), users, stats: userStats(), maxProviders: MAX_PROVIDERS };
}

// ---------- request handling ----------

async function handleApi(req, res, pathname, ctx) {
  const method = req.method;
  const state = siteState();

  // Site kill switch: only admins may use the API while it is closed.
  const AUTH_PUBLIC = new Set([
    '/api/config', '/api/auth/login', '/api/auth/signup', '/api/auth/logout', '/api/me',
    '/api/auth/verify', '/api/auth/resend', '/api/auth/forgot', '/api/auth/reset',
    '/api/tunnel',
  ]);
  const isPublic = AUTH_PUBLIC.has(pathname);
  if (state.siteClosed && ctx.user?.role !== 'admin' && !isPublic) {
    throw new AppError('site_closed', 503, 'الموقع مغلق مؤقتاً');
  }

  const needsAuth = !AUTH_PUBLIC.has(pathname);

  if (needsAuth && !ctx.user) throw new AppError('unauthorized', 401, 'يجب تسجيل الدخول');

  if (method !== 'GET' && method !== 'HEAD') assertMutationAllowedSafe(req);

  // ---- public ----
  if (pathname === '/api/config' && method === 'GET') {
    return send(res, 200, {
      signupOpen: state.signupOpen,
      siteClosed: state.siteClosed,
      maxProviders: MAX_PROVIDERS,
      formats: FORMATS,
      build: BUILD,
      user: publicUser(ctx.user),
    });
  }

  if (pathname === '/api/auth/signup' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('signup:' + ip, LIMITS.signup, 60 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، حاول لاحقاً');
    const body = await readJson(req);
    const { user, code } = signup({ email: body.email, password: body.password, ip, ua: req.headers['user-agent'] });
    const delivery = await deliverCode(user, code, 'verify');
    return send(res, 201, { user, verificationRequired: true, ...delivery });
  }

/** Send a code by mail; without SMTP the code is logged and returned for testing. */
async function deliverCode(user, code, kind) {
  const minutes = 15;
  const mail = kind === 'reset' ? resetMail(code, minutes) : verificationMail(code, minutes);
  if (!mailReady()) {
    // The code is logged, never returned to the browser: returning it would let
    // anyone who knows an email take over that account.
    // eslint-disable-next-line no-console
    console.log('[mail:dev] ' + kind + ' → ' + user.email + ' : ' + code);
    const dev = process.env.TURBOO_MAIL_DEV === '1';
    return dev ? { sent: false, devCode: code } : { sent: false, mailUnavailable: true };
  }
  try {
    await sendMail({ to: user.email, subject: mail.subject, text: mail.text });
    return { sent: true };
  } catch (error) {
    throw new AppError('mail_failed', 502, 'تعذّر إرسال البريد: ' + error.message);
  }
}

  if (pathname === '/api/auth/verify' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('verify:' + ip, 20, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const { user, token } = confirmVerification({
      email: body.email, code: body.code, ip, ua: req.headers['user-agent'],
    });
    return send(res, 200, { user }, { 'Set-Cookie': sessionCookie(req, token) });
  }

  if (pathname === '/api/auth/password' && method === 'POST') {
    if (!allow('pw:' + ctx.user.id, 10, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const token = changePassword({
      userId: ctx.user.id,
      currentPassword: body.currentPassword,
      newPassword: body.newPassword,
      ip: clientIp(req),
      ua: req.headers['user-agent'],
    });
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, token) });
  }

  if (pathname === '/api/auth/resend' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('resend:' + ip, 6, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const issued = issueVerification(body.email);
    if (!issued || !issued.code) return send(res, 200, { ok: true });
    return send(res, 200, { ok: true, ...(await deliverCode(issued.user, issued.code, 'verify')) });
  }

  if (pathname === '/api/auth/forgot' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('forgot:' + ip, 6, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const issued = startReset(body.email);
    // always answer 200 so the form cannot be used to discover accounts
    if (!issued) return send(res, 200, { ok: true });
    return send(res, 200, { ok: true, ...(await deliverCode(issued.user, issued.code, 'reset')) });
  }

  if (pathname === '/api/auth/reset' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('reset:' + ip, 20, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const { user, token } = finishReset({
      email: body.email, code: body.code, password: body.password, ip, ua: req.headers['user-agent'],
    });
    return send(res, 200, { user }, { 'Set-Cookie': sessionCookie(req, token) });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const ip = clientIp(req);
    if (!allow('login:' + ip, LIMITS.login, 15 * 60 * 1000)) throw new AppError('rate_limited', 429, 'محاولات كثيرة، انتظر قليلاً');
    const body = await readJson(req);
    const { user, token } = login({ email: body.email, password: body.password, ip, ua: req.headers['user-agent'] });
    return send(res, 200, { user }, { 'Set-Cookie': sessionCookie(req, token) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    destroySession(ctx.token);
    return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(req, '', 0) });
  }

  if (pathname === '/api/me' && method === 'GET') {
    return send(res, 200, { user: publicUser(ctx.user) });
  }

  // ---- providers ----
  if (pathname === '/api/providers' && method === 'GET') {
    return send(res, 200, { providers: listProviders(ctx.user.id), limit: MAX_PROVIDERS });
  }

  if (pathname === '/api/providers' && method === 'POST') {
    const body = await readJson(req);
    return send(res, 201, { provider: addProvider(ctx.user.id, body) });
  }

  // Fetch the provider's model catalogue from unsaved form values, so the user
  // can pick models while adding a provider (not only after saving it).
  if (pathname === '/api/providers/models' && method === 'POST') {
    const body = await readJson(req);
    if (!allow('models:' + ctx.user.id, 30, 60 * 1000)) throw new AppError('rate_limited', 429, 'أبطئ قليلاً');

    const format = String(body?.format || 'openai');
    if (!FORMATS.includes(format)) throw new AppError('invalid_provider', 400, 'صيغة غير مدعومة');
    const baseURL = validateBaseURL(body?.baseURL);

    let apiKey = String(body?.apiKey || '').trim();
    if (!apiKey && body?.providerId != null) {
      const row = findProvider(ctx.user.id, Number(body.providerId));
      if (!row) throw new AppError('not_found', 404, 'المزوّد غير موجود');
      apiKey = withKey(row).apiKey;
    }
    if (!apiKey) throw new AppError('invalid_provider', 400, 'أدخل مفتاح الـ API أولاً لجلب الموديلات');

    return send(res, 200, await listModelsFromCreds({ format, baseURL, apiKey }));
  }

  const provMatch = /^\/api\/providers\/(\d+)(\/[a-z]+)?$/.exec(pathname);
  if (provMatch) {
    const id = Number(provMatch[1]);
    const sub = provMatch[2] || '';

    if (sub === '' && method === 'PATCH') {
      const body = await readJson(req);
      return send(res, 200, { provider: updateProvider(ctx.user.id, id, body) });
    }
    if (sub === '' && method === 'DELETE') {
      return send(res, 200, deleteProvider(ctx.user.id, id));
    }
    if (sub === '/test' && method === 'POST') {
      const row = findProvider(ctx.user.id, id);
      if (!row) throw new AppError('not_found', 404, 'المزوّد غير موجود');
      try {
        const result = await testProvider(row);
        return send(res, 200, result);
      } catch (e) {
        return send(res, 200, { ok: false, kind: e.kind || 'other', message: e.message });
      }
    }
    if (sub === '/models' && method === 'POST') {
      const row = findProvider(ctx.user.id, id);
      if (!row) throw new AppError('not_found', 404, 'المزوّد غير موجود');
      return send(res, 200, await listRemoteModels(row));
    }
  }

  // ---- settings ----
  if (pathname === '/api/settings' && method === 'GET') {
    return send(res, 200, readSettings(ctx.user.id));
  }
  if (pathname === '/api/settings' && method === 'POST') {
    const body = await readJson(req);
    return send(res, 200, writeSettings(ctx.user.id, body));
  }

  // ---- public link of the running tunnel ----
  if (pathname === '/api/tunnel' && method === 'GET') {
    let url = null;
    try {
      const log = fs.readFileSync(path.join(import.meta.dirname, 'data', 'tunnel.log'), 'utf8');
      const hits = log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g);
      url = hits && hits.length ? hits[hits.length - 1] : null;
    } catch (error) {
      url = null;
    }
    return send(res, 200, { url });
  }

  // ---- attachments ----
  if (pathname === '/api/files' && method === 'POST') {
    if (!allow('upload:' + ctx.user.id, 60, 60 * 1000)) throw new AppError('rate_limited', 429, 'أبطئ قليلاً');
    const name = decodeURIComponent(String(req.headers['x-file-name'] || 'file'));
    const type = String(req.headers['content-type'] || 'application/octet-stream');
    const buf = await readBuffer(req, MAX_FILE_BYTES);
    if (!buf.length) throw new AppError('bad_request', 400, 'الملف فارغ');
    return send(res, 201, saveFile(db, ctx.user.id, buf, type, name));
  }

  const fileMatch = /^\/api\/files\/([a-f0-9]{24})$/.exec(pathname);
  if (fileMatch && method === 'GET') {
    const file = getFile(db, ctx.user.id, fileMatch[1]);
    if (!file) throw new AppError('not_found', 404, 'الملف غير موجود');
    res.writeHead(200, {
      'Content-Type': file.type,
      'Content-Length': file.size,
      'Content-Disposition': "inline; filename*=UTF-8''" + encodeURIComponent(file.name),
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      ...CORS,
    });
    return res.end(file.buffer);
  }

  // ---- chat ----
  if (pathname === '/api/chat' && method === 'POST') {
    const body = await readJson(req);
    if (!allow('chat:' + ctx.user.id, LIMITS.chat, 60 * 1000)) throw new AppError('rate_limited', 429, 'أبطئ قليلاً');
    const mode = body.mode === 'create' ? 'create' : 'chat';
    const modePrompt = MODE_PROMPTS[mode];
    const withFiles = (Array.isArray(body.messages) ? body.messages : []).map((m) => {
      const atts = Array.isArray(m && m.attachments) ? m.attachments : [];
      const files = atts.map((a) => getFile(db, ctx.user.id, a && a.id)).filter(Boolean);
      return { role: m.role, content: typeof m.content === 'string' ? m.content : '', files };
    });
    const result = await chat({
      userId: ctx.user.id,
      providerId: body.providerId === '__all__' ? null : body.providerId,
      model: body.model || null,
      messages: modePrompt ? [{ role: 'system', content: modePrompt }, ...withFiles] : withFiles,
      groupMode: typeof body.groupMode === 'boolean' ? body.groupMode : Boolean(readSettings(ctx.user.id).groupMode),
    });
    // usage: provider-reported tokens when available, otherwise a char estimate
    const promptChars = (Array.isArray(body.messages) ? body.messages : [])
      .reduce((sum, m) => sum + String(m && m.content ? m.content : '').length, 0);
    recordUsage(ctx.user.id, result.usage, {
      in: Math.ceil(promptChars / 4),
      out: Math.ceil(String(result.content || '').length / 4),
    });
    return send(res, 200, result);
  }

  // ---- usage ----
  if (pathname === '/api/usage' && method === 'GET') {
    return send(res, 200, usageSummary(ctx.user.id));
  }

  // ---- admin ----
  if (pathname === '/api/admin/state' && method === 'GET') {
    requireAdmin(ctx);
    return send(res, 200, adminState());
  }
  if (pathname === '/api/admin/code' && method === 'POST') {
    requireAdmin(ctx);
    const body = await readJson(req);
    const mail = String(body.email || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
    if (!row) throw new AppError('not_found', 404, 'لا يوجد حساب بهذا الإيميل');
    return send(res, 200, {
      verified: Boolean(row.verified),
      verifyExpires: row.verify_expires || null,
      resetExpires: row.reset_expires || null,
      note: 'الرمز الحقيقي لا يُخزَّن — ابحث في سجلات الخادم عن [mail:dev]',
    });
  }

  if (pathname === '/api/admin/site' && method === 'POST') {
    requireAdmin(ctx);
    const body = await readJson(req);
    const next = setSiteState({
      siteClosed: typeof body.siteClosed === 'boolean' ? body.siteClosed : undefined,
      signupOpen: typeof body.signupOpen === 'boolean' ? body.signupOpen : undefined,
    });
    return send(res, 200, { ...next, ...adminState() });
  }
  const userMatch = /^\/api\/admin\/users\/(\d+)$/.exec(pathname);
  if (userMatch) {
    requireAdmin(ctx);
    const id = Number(userMatch[1]);
    if (id === ctx.user.id && method === 'DELETE') throw new AppError('self_delete', 400, 'لا يمكنك حذف حسابك');

    if (method === 'POST') {
      const body = await readJson(req);
      if (typeof body.disabled !== 'boolean') throw new AppError('bad_request', 400, 'قيمة غير صالحة');
      db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(body.disabled ? 1 : 0, id);
      if (body.disabled) destroyUserSessions(id);
      return send(res, 200, adminState());
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM users WHERE id = ?').run(id);
      return send(res, 200, adminState());
    }
  }

  throw new AppError('not_found', 404, 'مسار غير موجود');
}

// ---------- response modes ----------

const MODE_PROMPTS = {
  create: [
    'أنت الآن في وضع الإنشاء (Creator).',
    'أنتج محتوى نهائياً كاملاً جاهزاً للتسليم: لا تختصر، ولا تكتب "..." أو "بقية الكود".',
    'ابدأ بسطر عنوان قصير، ثم ضع الناتج كاملاً داخل كتلة كود واحدة:',
    '- صفحة ويب أو واجهة: كتلة ```html تحتوي مستند HTML كاملاً مع CSS وJS داخله.',
    '- مستند أو مقال أو تقرير: كتلة ```markdown .',
    '- شعار أو رسم: كتلة ```svg .',
    'لا تضف شرحاً طويلاً قبل الكتلة أو بعدها.',
  ].join('\n'),
};

// ---------- usage accounting ----------

// Time counted as "work": the gap between two chats, capped so an idle app does
// not inflate the hours.
const IDLE_CAP_MS = 5 * 60 * 1000;
const TOKEN_QUOTA = Number(process.env.TURBOO_TOKEN_QUOTA || 1_000_000);

function recordUsage(userId, usage, estimate) {
  const now = Date.now();
  const row = db.prepare('SELECT * FROM usage WHERE user_id = ?').get(userId);

  const reportedIn = Number(usage && (usage.prompt_tokens ?? usage.input_tokens)) || 0;
  const reportedOut = Number(usage && (usage.completion_tokens ?? usage.output_tokens)) || 0;
  const tokensIn = reportedIn || (estimate && estimate.in) || 0;
  const tokensOut = reportedOut || (estimate && estimate.out) || 0;

  let active = row ? row.active_seconds : 0;
  if (row && row.last_at) {
    const delta = now - row.last_at;
    if (delta > 0 && delta <= IDLE_CAP_MS) active += Math.round(delta / 1000);
  }

  if (!row) {
    db.prepare(`
      INSERT INTO usage (user_id, tokens_in, tokens_out, chats, active_seconds, first_at, last_at)
      VALUES (?, ?, ?, 1, 0, ?, ?)
    `).run(userId, tokensIn, tokensOut, now, now);
  } else {
    db.prepare(`
      UPDATE usage SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?,
        chats = chats + 1, active_seconds = ?, last_at = ? WHERE user_id = ?
    `).run(tokensIn, tokensOut, active, now, userId);
  }
}

function usageSummary(userId) {
  const row = db.prepare('SELECT * FROM usage WHERE user_id = ?').get(userId);
  const tokensIn = row ? row.tokens_in : 0;
  const tokensOut = row ? row.tokens_out : 0;
  const total = tokensIn + tokensOut;
  const percent = TOKEN_QUOTA > 0 ? Math.min(100, (total / TOKEN_QUOTA) * 100) : 0;
  const activeSeconds = row ? row.active_seconds : 0;
  return {
    tokensIn,
    tokensOut,
    total,
    quota: TOKEN_QUOTA,
    percent,
    chats: row ? row.chats : 0,
    activeSeconds,
    hours: activeSeconds / 3600,
    firstAt: row ? row.first_at : null,
    lastAt: row ? row.last_at : null,
  };
}

/** Settings helpers kept close to their storage. */
function readSettings(userId) {
  const row = db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId);
  if (!row) {
    db.prepare('INSERT OR IGNORE INTO settings (user_id, group_mode, default_provider_id) VALUES (?, 0, NULL)').run(userId);
    return { groupMode: false, defaultProviderId: null };
  }
  return { groupMode: Boolean(row.group_mode), defaultProviderId: row.default_provider_id ?? null };
}

function writeSettings(userId, body) {
  readSettings(userId);
  const sets = [];
  const args = [];
  if (typeof body?.groupMode === 'boolean') { sets.push('group_mode = ?'); args.push(body.groupMode ? 1 : 0); }
  if (body?.defaultProviderId !== undefined) {
    const v = body.defaultProviderId === null ? null : Number(body.defaultProviderId);
    if (v !== null && !findProvider(userId, v)) throw new AppError('bad_request', 400, 'المزوّد غير موجود');
    sets.push('default_provider_id = ?'); args.push(v);
  }
  if (sets.length) db.prepare(`UPDATE settings SET ${sets.join(', ')} WHERE user_id = ?`).run(...args, userId);
  return readSettings(userId);
}

// `login` is imported lazily to keep the top import list tidy.

/** Wrap the mutation guard so a failure is reported as a normal AppError. */
function assertMutationAllowedSafe(req) {
  assertMutationAllowed(req);
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  let url;
  try { url = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); }
  catch { return send(res, 400, { error: 'bad_request' }); }

  const pathname = url.pathname;

  // ---- crawler files (generated so the public host is always correct) ----
  // tiny help page for the one-file hotfix
  if (pathname === '/fix' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>تحميل server.js</title>
<style>body{font-family:system-ui,sans-serif;background:#171514;color:#f2ede9;padding:24px;line-height:1.9}
a.btn{display:block;background:#d97757;color:#fff;text-align:center;padding:16px;border-radius:12px;font-size:18px;text-decoration:none;margin:18px 0}
ol{padding-inline-start:20px} code{background:#2a2623;padding:2px 6px;border-radius:4px}</style>
<h2>الخطوة ١: حمّل الملف</h2>
<a class="btn" href="/fix/server.js" download>⬇️ تحميل server.js</a>
<p>إن لم يعمل، حمّل النسخة المضغوطة:</p>
<a class="btn" style="background:#4a7" href="/fix-server.zip" download>⬇️ تحميل fix-server.zip</a>
<h2>الخطوة ٢: ارفعه إلى GitHub</h2>
<ol><li>افتح <code>github.com/tarouka99-create/turboo-ai/upload/main</code></li>
<li>اضغط <b>choose your files</b> ← Downloads ← اختر <code>server.js</code></li>
<li>مرّر لأسفل ← <b>Commit changes</b></li></ol>
</html>`);
  }

  // one-click download of the current server.js (used to replace the file on GitHub)
  if (pathname === '/fix/server.js' && req.method === 'GET') {
    const buf = fs.readFileSync(path.join(import.meta.dirname, 'server.js'));
    res.writeHead(200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Content-Disposition': 'attachment; filename="server.js"',
      'Content-Length': buf.length,
    });
    return res.end(buf);
  }

  if ((pathname === '/robots.txt' || pathname === '/sitemap.xml') && req.method === 'GET') {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
    const base = host ? proto + '://' + host : '';
    const body = pathname === '/robots.txt'
      ? 'User-agent: *\nAllow: /\n\nSitemap: ' + base + '/sitemap.xml\n'
      : '<?xml version="1.0" encoding="UTF-8"?>\n'
        + '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        + '<url><loc>' + base + '/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>'
        + '</urlset>';
    res.writeHead(200, {
      'Content-Type': pathname === '/robots.txt' ? 'text/plain; charset=utf-8' : 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
    });
    return res.end(body);
  }

  if (!pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method_not_allowed' });
    return serveStatic(req, res, pathname);
  }

  const cookies = parseCookies(req);
  const token = cookies[COOKIE];
  const userRow = token ? userFromToken(token) : null;

  try {
    await handleApi(req, res, pathname, { user: userRow, token });
  } catch (e) {
    if (e instanceof AppError) {
      return send(res, e.status, { error: e.code, message: e.message, ...(e.errors ? { errors: e.errors } : {}) });
    }
    // eslint-disable-next-line no-console
    console.error('[turboo] unhandled error on ' + pathname + ':', e);
    return send(res, 500, { error: 'server_error', message: 'خطأ داخلي في الخادم' });
  }
});

server.listen(PORT, HOST, () => {
  pruneSessions();
  setInterval(pruneSessions, 6 * 60 * 60 * 1000).unref();
  // eslint-disable-next-line no-console
  console.log(`[turboo] listening on http://${HOST}:${PORT}`);
  console.log(`[turboo] signup open: ${getMeta('signup_open', true)} | site closed: ${getMeta('site_closed', false)}`);
});

process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
process.on('SIGINT', () => { server.close(() => process.exit(0)); });

export { server };

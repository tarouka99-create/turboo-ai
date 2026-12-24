/**
 * End-to-end smoke test for the TuRbOoO AI multi-user API.
 * Usage: node scripts/smoke.mjs [baseURL]
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] || 'http://127.0.0.1:4181').replace(/\/+$/, '');
const HUB = path.join(import.meta.dirname, '..', '..', 'ai-hub');
const keys = JSON.parse(fs.readFileSync(path.join(HUB, 'keys.json'), 'utf8'));

let cookie = '';
let pass = 0;
let fail = 0;

function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}

async function call(method, url, body, opts = {}) {
  const headers = { 'X-Turboo': '1', ...(opts.headers || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie && !opts.noCookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  let data = null;
  const text = await res.text();
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

const email = 'test' + Date.now() + '@example.com';
const password = 'test-password-123';

console.log('=== public ===');
{
  const r = await call('GET', '/api/config');
  ok('GET /api/config 200', r.status === 200, JSON.stringify(r.data));
  ok('maxProviders = 6', r.data?.maxProviders === 6);
  ok('user is null before login', r.data?.user === null);
}

console.log('=== auth ===');
{
  const r = await call('POST', '/api/auth/signup', { email, password });
  ok('signup 201', r.status === 201, JSON.stringify(r.data));
  ok('first account is admin', r.data?.user?.role === 'admin', JSON.stringify(r.data?.user));
}
{
  const r = await call('GET', '/api/me');
  ok('GET /api/me works with cookie', r.status === 200 && r.data?.user?.email === email);
}
{
  const saved = cookie;
  cookie = '';
  const r = await call('POST', '/api/auth/login', { email, password });
  ok('login 200', r.status === 200, JSON.stringify(r.data));
  const r2 = await call('POST', '/api/auth/login', { email, password: 'wrong-password' });
  ok('wrong password → 401', r2.status === 401, JSON.stringify(r2.data));
  cookie = saved;
}
{
  const r = await call('POST', '/api/auth/signup', { email, password });
  ok('duplicate email → 409', r.status === 409 && r.data?.error === 'email_taken', JSON.stringify(r.data));
  const r2 = await call('POST', '/api/auth/signup', { email: 'x' + Date.now() + '@e.com', password: 'short' });
  ok('weak password → 400', r2.status === 400 && r2.data?.error === 'weak_password', JSON.stringify(r2.data));
}

console.log('=== empty account ===');
{
  const r = await call('GET', '/api/providers');
  ok('new account has zero providers', r.status === 200 && r.data.providers.length === 0, JSON.stringify(r.data));
  const c = await call('POST', '/api/chat', { messages: [{ role: 'user', content: 'hi' }] });
  ok('chat without providers → 400 no_providers', c.status === 400 && c.data?.error === 'no_providers', JSON.stringify(c.data));
}

console.log('=== providers + chat (real sensenova) ===');
let sensenovaId = null;
{
  const r = await call('POST', '/api/providers', {
    name: 'sensenova',
    format: 'openai',
    baseURL: 'https://token.sensenova.ai/v1',
    apiKey: keys.sensenova,
    models: [{ id: 'sensenova-6.8-flash', name: 'sensenova-6.8-flash', maxTokens: 65536 }],
    enabled: true,
    primary: true,
  });
  ok('add sensenova 201', r.status === 201, JSON.stringify(r.data));
  ok('api key never returned', r.data?.provider && r.data.provider.apiKey === undefined && r.data.provider.apiKeyMasked?.startsWith('••••'), JSON.stringify(r.data?.provider));
  sensenovaId = r.data?.provider?.id;
}
{
  const r = await call('POST', '/api/chat', { messages: [{ role: 'user', content: 'قل كلمة واحدة: يعمل' }] });
  ok('chat 200', r.status === 200, JSON.stringify(r.data).slice(0, 200));
  ok('chat answered', typeof r.data?.content === 'string' && r.data.content.length > 0);
  console.log('     provider=' + r.data?.provider + ' model=' + r.data?.model + ' content=' + JSON.stringify(r.data?.content));
}

console.log('=== mention routing (real freemodel/claude) ===');
{
  const r = await call('POST', '/api/providers', {
    name: 'freemodel',
    format: 'anthropic',
    baseURL: 'https://freemodel.in/v1',
    apiKey: keys.freemodel,
    models: [{ id: 'claude-haiku-5.5', name: 'Claude Haiku 5.5', maxTokens: 8192 }],
    enabled: true,
  });
  ok('add freemodel 201', r.status === 201, JSON.stringify(r.data));
}
{
  const r = await call('POST', '/api/chat', { messages: [{ role: 'user', content: '@claude قل كلمة واحدة: جاهز' }] });
  ok('@claude routed to freemodel', r.data?.provider === 'freemodel', JSON.stringify(r.data).slice(0, 300));
  ok('mentioned flag set', r.data?.mentioned === true);
  ok('mentionToken = claude', String(r.data?.mentionToken).toLowerCase() === 'claude');
  console.log('     provider=' + r.data?.provider + ' model=' + r.data?.model + ' content=' + JSON.stringify(r.data?.content));
}

console.log('=== six-provider limit ===');
{
  for (let i = 3; i <= 6; i++) {
    const r = await call('POST', '/api/providers', {
      name: 'dummy' + i, format: 'openai', baseURL: 'https://example.com/v1',
      apiKey: 'sk-dummy-' + i, models: [{ id: 'm' + i }], enabled: false,
    });
    ok('add dummy' + i + ' 201', r.status === 201, JSON.stringify(r.data));
  }
  const r = await call('POST', '/api/providers', {
    name: 'dummy7', format: 'openai', baseURL: 'https://example.com/v1',
    apiKey: 'sk-dummy-7', models: [{ id: 'm7' }],
  });
  ok('7th provider blocked (409 limit_reached)', r.status === 409 && r.data?.error === 'limit_reached', JSON.stringify(r.data));
}

console.log('=== settings + group mode ===');
{
  const r = await call('GET', '/api/settings');
  ok('GET settings 200', r.status === 200 && r.data?.groupMode === false, JSON.stringify(r.data));
  const w = await call('POST', '/api/settings', { groupMode: true });
  ok('group mode saved', w.status === 200 && w.data?.groupMode === true, JSON.stringify(w.data));
  const g = await call('POST', '/api/chat', { messages: [{ role: 'user', content: 'قل كلمة: فريق' }] });
  ok('group chat answered', g.status === 200 && g.data?.group === true, JSON.stringify(g.data).slice(0, 200));
}

console.log('=== csrf guard ===');
{
  const res = await fetch(BASE + '/api/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ name: 'x' }),
  });
  ok('mutation without X-Turboo → 403', res.status === 403, String(res.status));
}

console.log('=== admin kill switch ===');
{
  const r = await call('GET', '/api/admin/state');
  ok('admin state 200', r.status === 200 && Array.isArray(r.data?.users), JSON.stringify(r.data).slice(0, 160));

  const adminCookie = cookie;
  const other = await (async () => {
    const c = cookie; cookie = '';
    const s = await call('POST', '/api/auth/signup', { email: 'user2' + Date.now() + '@example.com', password });
    cookie = c;
    return s;
  })();
  ok('second account is a normal user', other.data?.user?.role === 'user', JSON.stringify(other.data?.user));
  const user2Cookie = other.data ? (await (async () => { return null; })()) : null;

  // log in as user2 to get its cookie
  let user2 = '';
  {
    const c = cookie; cookie = '';
    const r2 = await call('POST', '/api/auth/login', { email: other.data.user.email, password });
    user2 = cookie;
    cookie = c;
    ok('user2 login 200', r2.status === 200);
  }

  const close = await call('POST', '/api/admin/site', { siteClosed: true });
  ok('site closed by admin', close.status === 200 && close.data?.siteClosed === true, JSON.stringify(close.data).slice(0, 120));

  const saved = cookie; cookie = user2;
  const blocked = await call('GET', '/api/providers');
  ok('user request blocked while closed (503)', blocked.status === 503 && blocked.data?.error === 'site_closed', JSON.stringify(blocked.data));
  cookie = saved;
  const adminStill = await call('GET', '/api/providers');
  ok('admin still works while closed', adminStill.status === 200);

  const reopen = await call('POST', '/api/admin/site', { siteClosed: false });
  ok('site reopened', reopen.status === 200 && reopen.data?.siteClosed === false);
  cookie = user2;
  const after = await call('GET', '/api/providers');
  ok('user access restored', after.status === 200);
}

console.log('\n' + (fail === 0 ? '🎉 ALL PASSED' : '⚠️  FAILURES') + ` — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);

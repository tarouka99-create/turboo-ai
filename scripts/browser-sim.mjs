/**
 * Browser simulation: drives the API through the /turboo proxy exactly as the
 * web UI does — real `Origin`, `X-Turboo: 1`, cookies, PATCH/DELETE.
 *
 * This is the test that catches proxy/origin bugs the curl-only smoke test
 * cannot see.
 *
 * Usage: node scripts/browser-sim.mjs <baseURL> <origin> [adminEmail] [adminPassword]
 *   node scripts/browser-sim.mjs http://127.0.0.1:35879/turboo http://127.0.0.1:35879
 */
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.argv[2] || 'http://127.0.0.1:4181').replace(/\/+$/, '');
const ORIGIN = process.argv[3] || new URL(BASE).origin;
const ADMIN_EMAIL = process.argv[4] || 'owner@turboo.local';
const ADMIN_PASS = process.argv[5] || 'owner-pass-123';

const HUB = path.join(import.meta.dirname, '..', '..', 'ai-hub');
const keys = JSON.parse(fs.readFileSync(path.join(HUB, 'keys.json'), 'utf8'));

let cookie = '';
let pass = 0;
let fail = 0;

function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}

async function call(method, url, body) {
  const headers = { 'X-Turboo': '1', Origin: ORIGIN, Referer: ORIGIN + '/turboo/' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}

console.log('browser-sim → ' + BASE + '  (Origin: ' + ORIGIN + ')\n');

console.log('=== public ===');
{
  const r = await call('GET', '/api/config');
  ok('GET /api/config 200', r.status === 200, JSON.stringify(r.data));
}

console.log('=== signup + first mutation (the reported csrf failure) ===');
{
  const email = 'sim' + Date.now() + '@example.com';
  const r = await call('POST', '/api/auth/signup', { email, password: 'sim-password-123' });
  ok('POST signup with browser Origin → 201', r.status === 201, JSON.stringify(r.data));
  ok('cookie received', cookie.startsWith('turboo_session='), cookie);

  const p = await call('POST', '/api/providers', {
    name: 'sensenova', format: 'openai', baseURL: 'https://token.sensenova.ai/v1',
    apiKey: keys.sensenova,
    models: [{ id: 'sensenova-6.8-flash', name: 'sensenova-6.8-flash', maxTokens: 65536 }],
    enabled: true, primary: true,
  });
  ok('POST provider with browser Origin → 201', p.status === 201, JSON.stringify(p.data).slice(0, 200));
  const id = p.data?.provider?.id;

  const list = await call('GET', '/api/providers');
  ok('GET providers shows 1', list.status === 200 && list.data?.providers?.length === 1);

  const patch = await call('PATCH', '/api/providers/' + id, { name: 'sensenova-2' });
  ok('PATCH provider → 200', patch.status === 200 && patch.data?.provider?.name === 'sensenova-2', JSON.stringify(patch.data).slice(0, 160));

  const test = await call('POST', '/api/providers/' + id + '/test');
  ok('POST provider test → 200 with ok:true', test.status === 200 && test.data?.ok === true, JSON.stringify(test.data).slice(0, 200));

  const chat = await call('POST', '/api/chat', { messages: [{ role: 'user', content: 'قل كلمة: متصل' }] });
  ok('POST chat with browser Origin → 200', chat.status === 200 && typeof chat.data?.content === 'string', JSON.stringify(chat.data).slice(0, 200));
  console.log('     provider=' + chat.data?.provider + ' content=' + JSON.stringify(chat.data?.content));

  const settings = await call('POST', '/api/settings', { groupMode: true });
  ok('POST settings → 200', settings.status === 200 && settings.data?.groupMode === true, JSON.stringify(settings.data));

  const del = await call('DELETE', '/api/providers/' + id);
  ok('DELETE provider → 200', del.status === 200 && del.data?.ok === true, JSON.stringify(del.data));

  const after = await call('GET', '/api/providers');
  ok('providers back to 0', after.data?.providers?.length === 0);
}

console.log('=== admin surface (as owner) ===');
{
  cookie = '';
  const login = await call('POST', '/api/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASS });
  ok('owner login → 200', login.status === 200, JSON.stringify(login.data));
  ok('owner is admin', login.data?.user?.role === 'admin', JSON.stringify(login.data?.user));

  const st = await call('GET', '/api/admin/state');
  ok('GET /api/admin/state → 200', st.status === 200, JSON.stringify(st.data).slice(0, 160));
  ok('admin state lists users', Array.isArray(st.data?.users) && st.data.users.length >= 2);

  const site = await call('POST', '/api/admin/site', { siteClosed: true });
  ok('close site → 200', site.status === 200 && site.data?.siteClosed === true);
  const reopen = await call('POST', '/api/admin/site', { siteClosed: false });
  ok('reopen site → 200', reopen.status === 200 && reopen.data?.siteClosed === false);
}

console.log('\n' + (fail === 0 ? '🎉 BROWSER SIM PASSED' : '⚠️  FAILURES') + ` — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);

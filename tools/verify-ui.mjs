/**
 * Real DOM verification for the TuRbOoO AI UI (no browser needed).
 *
 * Loads public/index.html + public/app.js in jsdom, stubs the API, then clicks
 * the actual buttons and asserts the resulting DOM state — including the bug
 * where the quick menu stayed visible over the provider editor.
 */
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';

const PUBLIC = '/root/workspace/tarek work space/turboo-ai/public';
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const appjs = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
const langjs = fs.readFileSync(path.join(PUBLIC, 'lang.js'), 'utf8');

const PROVIDER = {
  id: 1, name: 'sensenova', format: 'openai', baseURL: 'https://token.sensenova.ai/v1',
  apiKeyMasked: '••••fF7n', models: [{ id: 'sensenova-6.9-flash', name: 'sensenova-6.9-flash', maxTokens: 65536 }],
  enabled: true, primary: true, thinking: 'medium',
};
const SETTINGS = { groupMode: false, defaultProviderId: null };

let pass = 0, fail = 0;
const errors = [];
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
}

const vc = new VirtualConsole();
vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.message || e)));
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

const dom = new JSDOM(html, {
  url: 'http://localhost/app/',
  runScripts: 'outside-only',
  pretendToBeVisual: true,
  virtualConsole: vc,
});
const { window } = dom;
const doc = window.document;

window.addEventListener('error', (e) => errors.push('window.error: ' + (e.message || e)));

// ---------- API stub ----------
const json = (body, status = 200) => Promise.resolve({
  ok: status < 400,
  status,
  headers: { get: () => null },
  json: async () => body,
  text: async () => JSON.stringify(body),
});

let settingsState = { ...SETTINGS };
let thinkingPuts = [];
const passwordPuts = [];
const uploaded = [];
window.fetch = (url, options = {}) => {
  const u = String(url);
  const method = String(options.method || 'GET').toUpperCase();
  if (u.endsWith('/api/config')) {
    return json({ signupOpen: true, siteClosed: false, maxProviders: 6, formats: ['openai', 'anthropic', 'gemini'], build: 'TEST-BUILD', user: { id: 1, email: 't@e.com', role: 'admin' } });
  }
  if (u.endsWith('/api/settings')) {
    if (method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      settingsState = { ...settingsState, ...body };
      return json(settingsState);
    }
    return json(settingsState);
  }
  if (u.endsWith('/api/providers')) return json({ providers: [PROVIDER], limit: 6 });
  if (/\/api\/providers\/\d+$/.test(u) && method === 'PATCH') {
    const body = JSON.parse(options.body || '{}');
    thinkingPuts.push(body.thinking);
    return json({ provider: { ...PROVIDER, ...body } });
  }
  if (u.includes('/api/files') && method === 'POST') {
    uploaded.push(String(options.headers && options.headers['X-File-Name'] || 'f'));
    return json({ id: 'abcdefabcdefabcdefabcd', name: 'note.txt', type: 'text/plain', size: 3 });
  }
  if (u.includes('/api/auth/password')) { passwordPuts.push(JSON.parse(options.body || '{}')); return json({ ok: true }); }
  if (u.endsWith('/api/usage')) {
    return json({ tokensIn: 12000, tokensOut: 3400, total: 15400, quota: 1000000,
      percent: 1.54, chats: 7, activeSeconds: 5400, hours: 1.5, firstAt: Date.now() - 5400000, lastAt: Date.now() });
  }
  if (u.endsWith('/api/chat')) {
    return json({ provider: 'sensenova', providerName: 'sensenova', providerId: 1,
      model: 'sensenova-6.9-flash', content: 'مرحبا من الوكيل\n\n```html\n<h1>مرحبا</h1>\n```', finish: 'stop', usage: null,
      attempted: 1, failover: false, group: true, mentioned: false, mentionToken: null, errors: [] });
  }
  if (u.endsWith('/api/admin/state')) return json({ siteClosed: false, signupOpen: true, users: [], stats: {}, maxProviders: 6 });
  return json({});
};

const waitFor = async (fn, label, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  console.log('  ⏱ timeout waiting for ' + label);
  return false;
};
const $ = (id) => doc.getElementById(id);
const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));

// ---------- boot ----------
window.eval(langjs);
window.eval(appjs);
await waitFor(() => $('agentChipText') && $('agentChipText').textContent.indexOf('sensenova') !== -1, 'boot/render');

console.log('=== boot ===');
ok('no JS errors during boot', errors.length === 0, errors.slice(0, 3).join(' | '));
ok('menu hidden at start', $('quickMenu').hidden === true);
ok('agent chip shows provider + model + thinking',
  /sensenova/.test($('agentChipText').textContent) && /متوسط/.test($('agentChipText').textContent),
  $('agentChipText').textContent);
ok('build stamp present in menu', doc.querySelector('.qm-build') !== null);

console.log('=== hamburger toggles the menu ===');
click($('menuBtn'));
ok('menu opens on ☰', $('quickMenu').hidden === false);
// regression: ☰ must NOT also open the sidebar drawer (two panels at once)
const sidebar = doc.getElementById('sidebar');
ok('sidebar drawer stays closed on ☰', !(sidebar && sidebar.classList.contains('is-open')),
   sidebar ? sidebar.className : 'no sidebar');
ok('drawer backdrop stays hidden', doc.getElementById('drawerBackdrop').hidden === true);
click($('menuBtn'));
ok('menu closes on second ☰', $('quickMenu').hidden === true);

console.log('=== opening a modal must close the menu ===');
click($('menuBtn'));
click($('qmSettings'));
ok('menu closed after Settings', $('quickMenu').hidden === true);
ok('settings modal open', $('settingsModal').hidden === false);
await waitFor(() => doc.querySelector('[data-action="edit"]'), 'settings provider row');

const editBtn = doc.querySelector('[data-action="edit"]');
ok('edit button rendered in settings', editBtn !== null);
if (editBtn) {
  click(editBtn);
  ok('provider editor opened', $('providerModal').hidden === false);
  ok('menu stays closed over the editor', $('quickMenu').hidden === true);
  ok('models picker stays hidden', $('pModelsPicker').hidden === true);

  // close the editor
  const close = $('providerModal').querySelector('[data-close-modal]');
  if (close) click(close);
}

console.log('=== agent picker ===');
click($('agentChip'));
ok('agent picker opens from the chip', $('agentPickerModal').hidden === false);
ok('agent picker lists the agent', $('agentList').children.length > 0, String($('agentList').children.length));
ok('menu not shown over the picker', $('quickMenu').hidden === true);
const pickClose = $('agentPickerModal').querySelector('[data-close-modal]');
if (pickClose) click(pickClose);
await waitFor(() => $('agentPickerModal').hidden === true, 'picker close');

console.log('=== thinking level ===');
if ($('quickMenu').hidden) click($('menuBtn'));
const think = $('thinkingSelect');
ok('thinking select reflects the provider', think.value === 'medium', think.value);
think.value = 'high';
think.dispatchEvent(new window.Event('change', { bubbles: true }));
await waitFor(() => thinkingPuts.includes('high'), 'thinking PATCH');
ok('thinking PATCH sent to the server', thinkingPuts.includes('high'), JSON.stringify(thinkingPuts));
await waitFor(() => /مرتفع/.test($('agentChipText').textContent), 'chip thinking update');
ok('agent chip updated to مرتفع', /مرتفع/.test($('agentChipText').textContent), $('agentChipText').textContent);

console.log('=== group toggle switch ===');
if ($('quickMenu').hidden) click($('menuBtn'));
const groupSwitch = $('groupToggle');
ok('group control is a switch, not a word button', groupSwitch !== null && groupSwitch.type === 'checkbox');
ok('switch is off while group mode is off', groupSwitch.checked === false);
groupSwitch.checked = true;
groupSwitch.dispatchEvent(new window.Event('change', { bubbles: true }));
await waitFor(() => settingsState.groupMode === true, 'group POST');
ok('group mode saved to the server', settingsState.groupMode === true, JSON.stringify(settingsState));
ok('switch reflects the saved state', groupSwitch.checked === true);

console.log('=== sending a message ===');
{
  const input = $('composerInput');
  const send = $('sendBtn');
  input.value = 'سؤال تجريبي';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  send.disabled = false;
  click(send);
  await waitFor(() => {
    const nodes = doc.querySelectorAll('.msg-assistant .bubble-assistant');
    return nodes.length > 0 && /مرحبا من الوكيل/.test(nodes[nodes.length - 1].textContent);
  }, 'assistant reply');

  const userBubble = doc.querySelector('.msg-user .bubble-user');
  ok('the sent message is shown', userBubble !== null && /سؤال تجريبي/.test(userBubble.textContent),
     userBubble ? userBubble.textContent : 'none');

  const foot = doc.querySelector('.msg-assistant .msg-foot');
  ok('agent name sits under the reply', foot !== null && foot.textContent.indexOf('sensenova') !== -1,
     foot ? foot.textContent.trim() : 'no .msg-foot');

  const agent = doc.querySelector('.msg-assistant .msg-agent');
  ok('agent name is rendered as its own element', agent !== null && agent.textContent.trim() === 'sensenova',
     agent ? agent.textContent : 'none');

  ok('the old head row is gone', doc.querySelector('.msg-assistant .msg-head') === null);
  ok('no "مجموعة" badge on the reply', doc.querySelector('.msg-assistant .badge-group') === null);
  ok('model name is not repeated on the reply',
     !doc.querySelector('.msg-assistant .badge-model') && !/sensenova-6\.9-flash/.test(doc.querySelector('.msg-assistant .msg-body').textContent),
     (doc.querySelector('.msg-assistant .msg-body') || {}).textContent);
}

console.log('=== language switching ===');
{
  const langSel = $('langSelect');
  ok('language selector exists in the menu', langSel !== null);
  ok('three languages offered', langSel && langSel.options.length === 3,
     langSel ? String(langSel.options.length) : 'none');

  const settingsItem = $('qmSettings');
  const arBefore = settingsItem.textContent.trim();

  langSel.value = 'en';
  langSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  const AR = /[\u0600-\u06FF]/;
  const menuText = doc.querySelector('#quickMenu').textContent;
  ok('the word «اللغة» itself is translated', /Language/.test(menuText), menuText.replace(/\s+/g,' ').slice(0,120));
  const bubbleText = (doc.querySelector('.msg-assistant .bubble-assistant') || {}).textContent || '';
  ok('Arabic reply text is never translated (regression)', bubbleText.indexOf('مرحبا من الوكيل') !== -1,
     JSON.stringify(bubbleText.slice(0, 40)));
  ok('no partial word substitution inside replies', bubbleText.indexOf('of الوكيل') === -1, bubbleText.slice(0, 40));
  ok('no Arabic text left in the whole menu', !AR.test(menuText),
     (menuText.match(/[\u0600-\u06FF][^\n]{0,40}/) || [''])[0]);
  // message bodies are user/provider content and must stay untouched;
  // the composer chrome around them is UI and must be translated.
  const chromeText = doc.querySelector('#composer').textContent + doc.querySelector('#topbarTitle').textContent
    + doc.querySelector('#topbarSub').textContent;
  ok('no Arabic left in the composer/topbar chrome', !AR.test(chromeText),
     (chromeText.match(/[\u0600-\u06FF][^\n]{0,40}/) || [''])[0]);
  ok('message content is not translated',
     /سؤال تجريبي/.test(doc.querySelector('.msg-user').textContent));

  // every other surface must be fully translated too
  const surfaces = {
    sidebar: doc.getElementById('sidebar'),
    settings: doc.getElementById('settingsModal'),
    editor: doc.getElementById('providerModal'),
    picker: doc.getElementById('agentPickerModal'),
    auth: doc.getElementById('authScreen'),
  };
  for (const [name, node] of Object.entries(surfaces)) {
    if (!node) continue;
    const text = node.textContent || '';
    const hit = (text.match(/[\u0600-\u06FF][^\n]{0,40}/) || [''])[0];
    ok('no Arabic left in ' + name, !hit, hit);
  }
  ok('English applied to the menu', settingsItem.textContent.trim() === 'Settings', settingsItem.textContent.trim());
  ok('direction switches to LTR', doc.documentElement.getAttribute('dir') === 'ltr',
     String(doc.documentElement.getAttribute('dir')));
  ok('html lang is en', doc.documentElement.getAttribute('lang') === 'en');
  // the chip may show the group label or the agent; either way it must be English
  ok('agent chip has no Arabic text in English mode',
     !/[\u0600-\u06FF]/.test($('agentChipText').textContent), $('agentChipText').textContent);
  ok('placeholder translated', $('composerInput').getAttribute('placeholder') === 'Type your message…',
     $('composerInput').getAttribute('placeholder'));

  langSel.value = 'fr';
  langSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  {
    const FR_AR = /[\u0600-\u06FF]/;
    const names = ['sidebar','settingsModal','providerModal','agentPickerModal','quickMenu'];
    for (const id of names) {
      const node = doc.getElementById(id);
      if (!node) continue;
      const text = node.textContent || '';
      const hit = (text.match(/[\u0600-\u06FF][^\n]{0,40}/) || [''])[0];
      ok('French: no Arabic left in ' + id, !hit, hit);
    }
    ok('French label applied', /Langue/.test(doc.getElementById('quickMenu').textContent));
  }
  ok('French applied to the menu', settingsItem.textContent.trim() === 'Paramètres', settingsItem.textContent.trim());
  ok('direction stays LTR for French', doc.documentElement.getAttribute('dir') === 'ltr');

  langSel.value = 'ar';
  langSel.dispatchEvent(new window.Event('change', { bubbles: true }));
  ok('Arabic restored', settingsItem.textContent.trim() === arBefore && doc.documentElement.getAttribute('dir') === 'rtl',
     settingsItem.textContent.trim());
  ok('Arabic text is back everywhere (no English leftovers)',
     /الإعدادات/.test(doc.getElementById('quickMenu').textContent)
     && /العمل كمجموعة/.test(doc.getElementById('quickMenu').textContent),
     doc.getElementById('quickMenu').textContent.replace(/\s+/g, ' ').slice(0, 120));
}

console.log('=== direction-aware layout (css) ===');
{
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  ok('RTL: closed drawer is pushed right (out of view)',
     /\.sidebar \{[^}]*translateX\(100%\)/s.test(css));
  ok('LTR: closed drawer is pushed left (out of view)',
     /html\[dir="ltr"\] \.sidebar \{[^}]*translateX\(-100%\)/s.test(css));
  ok('LTR: open drawer returns to 0',
     /html\[dir="ltr"\] \.sidebar\.is-open \{[^}]*translateX\(0\)/s.test(css));
  ok('LTR: switch knob travels the other way',
     /html\[dir="ltr"\] \.switch-input:checked \+ \.switch::after \{[^}]*translateX\(17px\)/s.test(css));
  ok('no fixed element is pinned with a hardcoded side',
     !/position: fixed[^}]*\b(left|right):\s*0/s.test(css.replace(/left: 50%/g, '')));
}

console.log('=== usage indicator ===');
{
  await waitFor(() => $('usageBar') && $('usageBar').hidden === false, 'usage bar');
  const bar = $('usageBar');
  ok('usage bar is visible', bar !== null && bar.hidden === false);
  ok('shows tokens spent', /15\.4K/.test($('usageTokens').textContent), $('usageTokens').textContent);
  ok('shows the quota percentage', /1\.5%/.test($('usagePercent').textContent), $('usagePercent').textContent);
  ok('shows hours worked', /1\.5/.test($('usageHours').textContent), $('usageHours').textContent);
  const box = doc.querySelector('.composer-box');
  const after = box && (box.compareDocumentPosition(bar) & window.Node.DOCUMENT_POSITION_FOLLOWING);
  ok('usage bar sits below the composer box', Boolean(after));
  ok('the old mention hint was removed', doc.querySelector('.composer-hint') === null);
  ok('meter width follows the percentage',
     /1\.54%|1\.5%/.test($('usageMeterFill').style.width), $('usageMeterFill').style.width);
}

console.log('=== auth panels (verification / reset) ===');
{
  const app = doc.getElementById('appView');
  const auth = doc.getElementById('authScreen');
  if (auth) auth.hidden = false;
  const show = (id) => { const n = doc.getElementById(id); return n && n.hidden === false; };

  click($('forgotLink'));
  ok('forgot password panel opens', show('forgotForm') && !show('loginForm'));

  $('forgotEmail').value = 'a@b.com';
  click($('forgotBack'));
  ok('back returns to login', show('loginForm'));

  // simulate the signup response that requires verification
  window.__setMode && window.__setMode('verify');
  const vf = doc.getElementById('verifyForm');
  ok('verification panel exists in the markup', vf !== null);

  const rf = doc.getElementById('resetForm');
  ok('reset panel exists in the markup', rf !== null);
  ok('both have a code input', doc.getElementById('verifyCode') !== null && doc.getElementById('resetCode') !== null);
  ok('reset has a new-password field', doc.getElementById('resetPassword') !== null);
}

console.log('=== attachments ===');
{
  const file = new window.File([new Uint8Array([1, 2, 3])], 'note.txt', { type: 'text/plain' });
  Object.defineProperty($('fileInput'), 'files', { value: [file], configurable: true });
  $('fileInput').dispatchEvent(new window.Event('change', { bubbles: true }));

  await waitFor(() => $('pendingFiles') && $('pendingFiles').hidden === false, 'pending strip');
  ok('picked file appears as a pending attachment', doc.querySelectorAll('#pendingFiles .pending-item').length === 1);
  ok('send is enabled without any text', $('sendBtn').disabled === false);

  $('composerInput').value = '';
  $('composerInput').dispatchEvent(new window.Event('input', { bubbles: true }));
  $('composerInput').value = 'شاهد الملف';
  $('composerInput').dispatchEvent(new window.Event('input', { bubbles: true }));
  click($('sendBtn'));
  await waitFor(() => uploaded.length > 0, 'upload');
  ok('the file is uploaded before sending', uploaded.length === 1, JSON.stringify(uploaded));
  await waitFor(() => doc.querySelectorAll('.msg-user .msg-files a, .msg-user .msg-files img').length > 0, 'attachment render');
  ok('the sent message shows its attachment', doc.querySelectorAll('.msg-user .msg-files a, .msg-user .msg-files img').length > 0);
  ok('pending strip is cleared', $('pendingFiles').hidden === true);
}

console.log('=== composer controls placement ===');
{
  const box = doc.querySelector('.composer-box');
  ok('the + button lives inside the writing area', box && box.contains($('plusBtn')));
  ok('the microphone lives inside the writing area', box && box.contains($('attachVoice')));
  ok('the old attachment row is gone', doc.querySelector('.attach-row') === null);
  ok('the + menu starts closed', $('attachMenu').hidden === true);
  click($('plusBtn'));
  ok('the + menu opens', $('attachMenu').hidden === false);
  ok('it offers file/image and location',
     doc.getElementById('menuFile') !== null && doc.getElementById('menuLocation') !== null);
  click($('menuFile'));
  ok('choosing an option closes the menu', $('attachMenu').hidden === true);
}

console.log('=== chat / creator modes ===');
{
  ok('mode switch exists in the menu', $('modeChat') !== null && $('modeCreate') !== null);
  click($('modeCreate'));
  ok('creator mode activates', $('modeCreate').classList.contains('is-active') && !$('modeChat').classList.contains('is-active'));
  ok('the chip shows the mode', /إنشاء/.test($('agentChipText').textContent), $('agentChipText').textContent);

  // the last assistant reply carries an html block -> a creator panel button
  await waitFor(() => doc.querySelector('[data-artifact]'), 'artifact button');
  const artBtn = doc.querySelector('[data-artifact]');
  ok('a deliverable reply offers the creator panel', artBtn !== null);
  click(artBtn);
  ok('the creator panel opens', $('artifactPanel').hidden === false);
  ok('the artifact is rendered in the preview frame',
     /<h1>/.test($('artifactFrame').getAttribute('srcdoc') || ''));
  click($('artifactClose'));
  ok('the panel closes', $('artifactPanel').hidden === true);

  click($('modeChat'));
  ok('chat mode restores', $('modeChat').classList.contains('is-active'));
}

console.log('=== language on the main interface ===');
{
  ok('language button sits in the topbar', $('langBtn') !== null && doc.querySelector('.topbar').contains($('langBtn')));
  ok('the demo wording is gone', doc.body.textContent.indexOf('مساحة تجريبية') === -1);
  ok('the auth screen has its own language row', doc.querySelectorAll('.auth-lang [data-lang]').length === 3);

  ok('the language menu starts closed', $('langMenu').hidden === true);
  click($('langBtn'));
  ok('the language menu opens from the topbar', $('langMenu').hidden === false);

  const en = doc.querySelector('#langMenu [data-lang="en"]');
  click(en);
  await waitFor(() => $('langBtn').textContent.trim() === 'EN', 'language switch');
  ok('the button shows the active language', $('langBtn').textContent.trim() === 'EN');
  ok('the interface switched to English', doc.getElementById('quickMenu').textContent.indexOf('Settings') !== -1);
  ok('the menu closed after choosing', $('langMenu').hidden === true);

  click($('langBtn'));
  click(doc.querySelector('#langMenu [data-lang="ar"]'));
  await waitFor(() => $('langBtn').textContent.trim() === 'AR', 'back to arabic');
  ok('switching back to Arabic works', doc.documentElement.getAttribute('dir') === 'rtl');
}

console.log('=== change password (settings) ===');
{
  ok('settings has a password form', doc.getElementById('passwordForm') !== null);
  ok('it asks for current, new and confirm',
     ['currentPassword','newPassword','confirmPassword'].every((id) => doc.getElementById(id) !== null));

  $('currentPassword').value = 'old-pass';
  $('newPassword').value = 'new-pass-456';
  $('confirmPassword').value = 'new-pass-999';
  $('passwordForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 50));
  ok('mismatched confirmation is blocked locally', passwordPuts.length === 0 && $('passwordError').hidden === false,
     $('passwordError').textContent);

  $('confirmPassword').value = 'new-pass-456';
  $('passwordForm').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => passwordPuts.length > 0, 'password post');
  ok('a valid change is sent to the server', passwordPuts.length === 1 && passwordPuts[0].newPassword === 'new-pass-456',
     JSON.stringify(passwordPuts[0] || {}));
  await waitFor(() => $('currentPassword').value === '', 'fields cleared');
  ok('the fields are cleared after success', $('currentPassword').value === '');
}

console.log('=== show/hide password ===');
{
  const eye = doc.querySelector('[data-pw="loginPassword"]');
  ok('password fields have an eye toggle', doc.querySelectorAll('[data-pw]').length >= 7,
     String(doc.querySelectorAll('[data-pw]').length));
  ok('login password starts hidden', $('loginPassword').type === 'password');
  click(eye);
  ok('the eye reveals the password', $('loginPassword').type === 'text');
  click(eye);
  ok('clicking again hides it', $('loginPassword').type === 'password');
}

console.log('=== errors ===');
ok('no JS errors overall', errors.length === 0, errors.slice(0, 5).join(' | '));

console.log('\n' + (fail === 0 ? '🎉 ALL UI CHECKS PASSED' : '⚠️  FAILURES') + ` — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);

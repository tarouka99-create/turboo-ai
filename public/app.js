/* ============================================================
   TuRbOoO AI — frontend (vanilla ES module, no build step)
   State-driven single page. Served under a path prefix:
   every request is built from location.pathname, never "/api".
   ============================================================ */

'use strict';

/* ------------------------------------------------------------------
   Constants
   ------------------------------------------------------------------ */

const API_BASE = (() => {
  let path = location.pathname || '/';
  path = path.replace(/\/index\.html?$/i, '');
  path = path.replace(/\/+$/, '');
  return path + '/api';
})();

const LS_KEY = 'turboo.selection.v1';
const MAX_TOKENS_DEFAULT = 4096;
const ALL_PROVIDERS = '__all__';

const ERROR_MESSAGES = {
  bad_credentials: 'الإيميل أو كلمة المرور غير صحيحة',
  email_taken: 'هذا الإيميل مسجّل مسبقاً',
  weak_password: 'كلمة المرور 8 أحرف على الأقل',
  rate_limited: 'محاولات كثيرة، انتظر قليلاً',
  unverified: 'أكّد إيميلك أولاً — أدخل الرمز المُرسل إلى بريدك.',
  bad_code: 'الرمز غير صحيح',
  bad_password: 'كلمة المرور الحالية غير صحيحة',
  same_password: 'الكلمة الجديدة مطابقة للحالية',
  code_expired: 'انتهت صلاحية الرمز — اطلب رمزاً جديداً',
  mail_failed: 'تعذّر إرسال البريد — تحقق من إعدادات البريد',
  mail_unavailable: 'خدمة البريد غير مهيّأة',
  signup_closed: 'التسجيل مغلق حالياً',
  site_closed: 'الموقع مغلق مؤقتاً',
  bad_email: 'الإيميل غير صالح',
  disabled: 'هذا الحساب معطّل',
  unauthorized: 'انتهت الجلسة، سجّل الدخول من جديد',
  forbidden: 'غير مصرّح لك بهذا الإجراء',
  limit_reached: 'الحد الأقصى 6 مزوّدين في هذه المرحلة',
  invalid_provider: 'بيانات المزوّد غير مكتملة أو غير صالحة',
  duplicate_name: 'يوجد مزوّد آخر بنفس الاسم',
  no_providers: 'ما عندك مزوّد مفعّل — أضف مزوّداً أولاً',
  all_failed: 'فشلت كل المزوّدات — جرّب مزوّداً آخر أو تحقق من مفاتيحك',
  bad_request: 'طلب غير صالح',
  csrf: 'تعذّر التحقق من الطلب — أعد المحاولة',
  self_delete: 'لا يمكنك حذف حسابك',
  models_unavailable: 'تعذّر جلب قائمة الموديلات من المزوّد',
  not_found: 'العنصر غير موجود',
  network: 'تعذّر الاتصال بالخادم'
};

const FORMAT_LABELS = {
  openai: 'OpenAI متوافق',
  anthropic: 'Anthropic',
  gemini: 'Gemini'
};

const FORMAT_BADGES = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  gemini: 'Gemini'
};

const ROLE_LABELS = {
  admin: 'مدير',
  user: 'مستخدم'
};

const KIND_LABELS = {
  auth: 'المفتاح غير صالح',
  quota: 'الحصة منتهية',
  network: 'تعذّر الوصول',
  rate: 'تجاوز الحد',
  ratelimit: 'تجاوز الحد',
  empty: 'رد فارغ',
  model: 'الموديل غير متاح',
  server: 'خطأ من الخادم',
  other: 'خطأ غير معروف'
};

const ADMIN_STAT_LABELS = {
  users: 'مستخدم',
  providers: 'مزوّد',
  messages: 'رسالة',
  sessions: 'جلسة',
  chats: 'محادثة'
};

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

/* ------------------------------------------------------------------
   State
   ------------------------------------------------------------------ */

const state = {
  view: 'boot',
  authMode: 'login',
  user: null,
  config: { signupOpen: true, siteClosed: false, maxProviders: 6, user: null },
  providers: [],
  providerLimit: 6,
  settings: { groupMode: false, defaultProviderId: null },
  selection: { providerId: ALL_PROVIDERS, models: {} },
  pendingEmail: '',
  pending: [],
  recorder: null,
  mode: 'chat',
  artifact: null,
  messages: [],
  sending: false,
  tab: 'chat',
  admin: null,
  adminBusy: false,
  editor: { providerId: null, models: [], saving: false, picker: [], pickerQuery: '' },
  emptyAction: 'add',
  confirmCancel: null,
  unauthorized: false
};

/* Modal stack: keeps the settings modal visible underneath the
   provider editor / confirm dialog. */
const modalStack = [];

/* ------------------------------------------------------------------
   Tiny DOM + formatting helpers
   ------------------------------------------------------------------ */

/** Translate a UI string (optionally with {placeholders}) for the active language. */
function tr(text, vars) {
  return window.TurbooI18n ? window.TurbooI18n.t(text, vars) : text;
}

function $(selector, root) {
  return (root || document).querySelector(selector);
}

function $$(selector, root) {
  return Array.prototype.slice.call((root || document).querySelectorAll(selector));
}

function on(id, type, handler) {
  const node = document.getElementById(id);
  if (node) node.addEventListener(type, handler);
  return node;
}

function getValue(id) {
  const node = document.getElementById(id);
  return node && 'value' in node ? String(node.value == null ? '' : node.value) : '';
}

function setValue(id, value) {
  const node = document.getElementById(id);
  if (node && 'value' in node) node.value = value == null ? '' : String(value);
}

function getChecked(id) {
  const node = document.getElementById(id);
  return !!(node && node.checked);
}

function setChecked(id, value) {
  const node = document.getElementById(id);
  if (node && 'checked' in node) node.checked = !!value;
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (character) => HTML_ESCAPES[character] || character);
}

function uid() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function initial(value) {
  const text = String(value == null ? '' : value).trim();
  return text ? text.charAt(0).toUpperCase() : '؟';
}

function modelsCountText(count) {
  const n = Number(count) || 0;
  if (n === 0) return tr('بدون موديلات');
  if (n === 1) return tr('موديل واحد');
  if (n === 2) return tr('موديلان');
  return tr('{n} موديلات', { n: n });
}

function isAdmin() {
  return !!(state.user && state.user.role === 'admin');
}

function findProvider(id) {
  if (id == null) return null;
  return state.providers.find((provider) => provider && String(provider.id) === String(id)) || null;
}

function enabledProviders() {
  return state.providers.filter((provider) => provider && provider.enabled !== false);
}

/* ------------------------------------------------------------------
   API layer
   ------------------------------------------------------------------ */

class ApiError extends Error {
  constructor(code, message, status, data) {
    super(message || code);
    this.name = 'ApiError';
    this.code = code || 'unknown';
    this.status = status || 0;
    this.data = data || null;
  }
}

async function api(path, options) {
  const opts = options || {};
  const method = String(opts.method || 'GET').toUpperCase();
  const headers = { Accept: 'application/json' };
  const init = { method: method, headers: headers, credentials: 'same-origin' };

  if (opts.body !== undefined && opts.body !== null) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  if (method !== 'GET' && method !== 'HEAD') headers['X-Turboo'] = '1';

  let response;
  try {
    response = await fetch(API_BASE + path, init);
  } catch (error) {
    throw new ApiError('network', 'network', 0, null);
  }

  let raw = '';
  try {
    raw = await response.text();
  } catch (error) {
    raw = '';
  }

  let data = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch (error) {
      data = null;
    }
  }

  if (!response.ok) {
    const code = (data && data.error) || ('http_' + response.status);
    const message = (data && data.message) || '';
    if (response.status === 401 && code === 'unauthorized' && state.view === 'app') {
      handleUnauthorized();
    }
    throw new ApiError(code, message, response.status, data);
  }

  return data;
}

function errText(error) {
  if (!error) return 'حدث خطأ غير متوقع';
  if (ERROR_MESSAGES[error.code]) return ERROR_MESSAGES[error.code];
  const message = typeof error.message === 'string' ? error.message.trim() : '';
  if (message && !/^[a-z0-9_]+$/i.test(message)) return message;
  if (error.status === 0 || error.code === 'network') return ERROR_MESSAGES.network;
  return 'حدث خطأ غير متوقع، حاول مرة أخرى';
}

/* ------------------------------------------------------------------
   Toast + busy helpers
   ------------------------------------------------------------------ */

function toast(message, type, duration) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const kind = type || 'info';
  const node = document.createElement('div');
  node.className = 'toast toast-' + kind;
  const icon = kind === 'success' ? '✓' : kind === 'error' ? '!' : 'i';
  const iconNode = document.createElement('span');
  iconNode.className = 'toast-icon';
  iconNode.textContent = icon;
  const textNode = document.createElement('span');
  textNode.className = 'toast-text';
  textNode.textContent = String(message == null ? '' : message);
  node.appendChild(iconNode);
  node.appendChild(textNode);
  root.appendChild(node);
  const life = typeof duration === 'number' ? duration : 3800;
  setTimeout(() => {
    node.classList.add('is-out');
    setTimeout(() => {
      if (node.parentNode) node.parentNode.removeChild(node);
    }, 260);
  }, life);
}

function setBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.label) button.dataset.label = button.textContent || '';
    button.disabled = true;
    button.classList.add('is-busy');
    if (busyLabel) button.textContent = busyLabel;
  } else {
    button.disabled = false;
    button.classList.remove('is-busy');
    if (button.dataset.label !== undefined) {
      button.textContent = button.dataset.label;
      delete button.dataset.label;
    }
  }
}

/* ------------------------------------------------------------------
   Screens
   ------------------------------------------------------------------ */

const SCREEN_IDS = {
  boot: 'bootScreen',
  auth: 'authScreen',
  closed: 'closedScreen',
  app: 'appScreen'
};

function showScreen(name) {
  state.view = name;
  Object.keys(SCREEN_IDS).forEach((key) => {
    const node = document.getElementById(SCREEN_IDS[key]);
    if (node) node.hidden = key !== name;
  });
  document.body.classList.toggle('is-app', name === 'app');
  if (name !== 'app') closeAllModals();
  if (name === 'auth') renderAuth();
}

function showClosed() {
  closeDrawer();
  closeAllModals();
  showScreen('closed');
}

function resetApp() {
  state.user = null;
  state.providers = [];
  state.messages = [];
  state.settings = { groupMode: false, defaultProviderId: null };
  state.selection = { providerId: ALL_PROVIDERS, models: {} };
  state.admin = null;
  state.tab = 'chat';
  state.sending = false;
  state.editor = { providerId: null, models: [], saving: false, picker: [], pickerQuery: '' };
}

function handleUnauthorized() {
  if (state.unauthorized) return;
  state.unauthorized = true;
  resetApp();
  closeAllModals();
  showScreen('auth');
  showAuthError(ERROR_MESSAGES.unauthorized);
  setTimeout(() => {
    state.unauthorized = false;
  }, 1200);
}

/* ------------------------------------------------------------------
   Boot
   ------------------------------------------------------------------ */

async function boot() {
  showScreen('boot');
  try {
    const config = await api('/config');
    if (config && typeof config === 'object') {
      state.config = Object.assign({}, state.config, config);
    }
    if (config && Number(config.maxProviders) > 0) state.providerLimit = Number(config.maxProviders);
    state.user = config && config.user ? config.user : null;
  } catch (error) {
    state.user = null;
    toast(errText(error), 'error');
    showScreen('auth');
    return;
  }

  if (!state.user) {
    showScreen(state.config.siteClosed ? 'closed' : 'auth');
    return;
  }

  if (state.config.siteClosed && !isAdmin()) {
    showScreen('closed');
    return;
  }

  await enterApp();
  refreshUsage();
}

async function enterApp() {
  state.messages = [];
  showScreen('app');
  setTab('chat');

  await Promise.all([refreshProviders(), refreshSettings()]);
  if (state.view !== 'app') return;

  restoreSelection();
  renderAll();
  closeDrawer();
}

/* ------------------------------------------------------------------
   Data loading
   ------------------------------------------------------------------ */

async function refreshProviders() {
  try {
    const data = await api('/providers');
    const list = data && Array.isArray(data.providers) ? data.providers : [];
    state.providers = list.filter((provider) => provider && provider.id != null);
    if (data && Number(data.limit) > 0) state.providerLimit = Number(data.limit);
    ensureDefaultSelection();
    return true;
  } catch (error) {
    if (error && error.code === 'unverified') {
      state.pendingEmail = email;
      switchAuthMode('verify');
      showAuthError(tr('أكّد إيميلك أولاً — أدخل الرمز المُرسل إلى بريدك.'));
      setBusy(button, false);
      return;
    }
    if (error.code === 'site_closed') {
      showClosed();
      return false;
    }
    if (error.code === 'unauthorized') return false;
    toast(errText(error), 'error');
    return false;
  }
}

async function refreshSettings() {
  try {
    const data = await api('/settings');
    if (data && typeof data === 'object') {
      state.settings = {
        groupMode: !!data.groupMode,
        defaultProviderId: data.defaultProviderId == null ? null : data.defaultProviderId
      };
    }
    return true;
  } catch (error) {
    if (error.code === 'site_closed') {
      showClosed();
      return false;
    }
    if (error.code === 'unauthorized') return false;
    return false;
  }
}

async function saveSettings(patch) {
  const next = {
    groupMode: patch && 'groupMode' in patch ? !!patch.groupMode : !!state.settings.groupMode,
    defaultProviderId: patch && 'defaultProviderId' in patch
      ? patch.defaultProviderId
      : (state.settings.defaultProviderId == null ? null : state.settings.defaultProviderId)
  };
  const data = await api('/settings', { method: 'POST', body: next });
  if (data && typeof data === 'object') {
    state.settings = {
      groupMode: !!data.groupMode,
      defaultProviderId: data.defaultProviderId == null ? null : data.defaultProviderId
    };
  } else {
    state.settings = {
      groupMode: !!next.groupMode,
      defaultProviderId: next.defaultProviderId == null ? null : next.defaultProviderId
    };
  }
  return state.settings;
}

/* ------------------------------------------------------------------
   Selection (provider / model) + localStorage
   ------------------------------------------------------------------ */

function readSavedSelection() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
    return null;
  } catch (error) {
    return null;
  }
}

function saveSelection() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state.selection));
  } catch (error) {
    /* storage may be unavailable — chat still works in memory */
  }
}

function pickDefaultProviderId(enabled) {
  if (!enabled.length) return ALL_PROVIDERS;
  const primary = enabled.find((provider) => provider && provider.primary);
  if (primary) return primary.id;
  const fallbackId = state.settings.defaultProviderId;
  if (fallbackId != null) {
    const bySettings = enabled.find((provider) => provider && String(provider.id) === String(fallbackId));
    if (bySettings) return bySettings.id;
  }
  return enabled[0].id;
}

function ensureSelectionValid() {
  const enabled = enabledProviders();
  const selection = state.selection;

  if (selection.providerId !== ALL_PROVIDERS) {
    const current = findProvider(selection.providerId);
    if (!current || current.enabled === false) {
      selection.providerId = pickDefaultProviderId(enabled);
    }
  }

  if (selection.providerId !== ALL_PROVIDERS) {
    const provider = findProvider(selection.providerId);
    if (provider) {
      const models = Array.isArray(provider.models) ? provider.models.filter((model) => model && model.id != null) : [];
      const stored = selection.models[String(provider.id)];
      const valid = !!stored && models.some((model) => String(model.id) === String(stored));
      if (stored === undefined || stored === null || (stored && !valid)) {
        selection.models[String(provider.id)] = models.length ? String(models[0].id) : '';
      }
    }
  }

  saveSelection();
}

/**
 * On a fresh install nothing is selected, so the app used to fall back to
 * "الجميع" and the model selector stayed empty. Pick the primary provider (or
 * the first enabled one) with its first model instead — only when the user has
 * not chosen anything yet.
 */
function ensureDefaultSelection() {
  const saved = readSavedSelection();
  if (saved && saved.providerId != null) return;
  if (!state.providers.length) return;

  const target = state.providers.find((provider) => provider.primary && provider.enabled !== false)
    || state.providers.find((provider) => provider.enabled !== false)
    || state.providers[0];
  if (!target) return;

  state.selection.providerId = String(target.id);
  const models = Array.isArray(target.models) ? target.models : [];
  if (models.length && !state.selection.models[String(target.id)]) {
    state.selection.models[String(target.id)] = String(models[0].id);
  }
  saveSelection();
}

function restoreSelection() {
  const saved = readSavedSelection();
  let providerId = saved && saved.providerId != null ? saved.providerId : ALL_PROVIDERS;
  if (providerId !== ALL_PROVIDERS) {
    providerId = Number(providerId);
    if (!Number.isFinite(providerId)) providerId = ALL_PROVIDERS;
  }
  state.selection = {
    providerId: providerId,
    models: saved && saved.models && typeof saved.models === 'object' ? saved.models : {}
  };
  ensureSelectionValid();
}

/* ------------------------------------------------------------------
   Rendering: chrome / sidebar / topbar
   ------------------------------------------------------------------ */

function renderAll() {
  renderChrome();
  renderSidebarProviders();
  renderTopbar();
  renderChat();
}

function renderChrome() {
  const email = document.getElementById('meEmail');
  if (email) email.textContent = state.user ? String(state.user.email || '—') : '—';
  const role = document.getElementById('meRole');
  if (role) role.textContent = state.user ? (ROLE_LABELS[state.user.role] || 'مستخدم') : '—';
  const avatar = document.getElementById('meAvatar');
  if (avatar) avatar.textContent = initial(state.user ? state.user.email : '');
  const navAdmin = document.getElementById('navAdmin');
  if (navAdmin) navAdmin.hidden = !isAdmin();
  const menuAdmin = document.getElementById('qmAdmin');
  if (menuAdmin) menuAdmin.hidden = !isAdmin();
  const title = document.getElementById('topbarTitle');
  if (title) title.textContent = state.tab === 'admin' ? 'الإدارة' : 'TuRbOoO AI';
}

function renderSidebarProviders() {
  const list = document.getElementById('sidebarProviders');
  if (!list) return;

  if (!state.providers.length) {
    list.innerHTML = '<p class="sidebar-empty">ما أضفت مزوّداً بعد — أضف أول مزوّد لتظهر هنا.</p>';
  } else {
    list.innerHTML = state.providers.map((provider) => {
      const active = !state.settings.groupMode && String(state.selection.providerId) === String(provider.id);
      const models = Array.isArray(provider.models) ? provider.models.length : 0;
      const label = provider.name ? String(provider.name) : ('مزوّد ' + provider.id);
      const format = FORMAT_BADGES[provider.format] || provider.format || '—';
      const off = provider.enabled === false;
      return '<button type="button" class="provider-item' + (active ? ' is-active' : '') + '" data-provider-id="' + escapeHtml(provider.id) + '">' +
        '<span class="provider-dot">' + escapeHtml(initial(label)) + '</span>' +
        '<span class="provider-item-text">' +
          '<strong>' + escapeHtml(label) + '</strong>' +
          '<small>' + escapeHtml(format) + ' · ' + escapeHtml(modelsCountText(models)) + (off ? ' · معطّل' : '') + '</small>' +
        '</span>' +
        (provider.primary ? '<span class="provider-state">★</span>' : '') +
      '</button>';
    }).join('');
  }

  const all = document.getElementById('providerAll');
  if (all) {
    const isAll = state.settings.groupMode || String(state.selection.providerId) === ALL_PROVIDERS;
    all.classList.toggle('is-active', isAll);
  }

  const addButton = document.getElementById('sidebarAddProvider');
  if (addButton) addButton.hidden = state.providers.length >= state.providerLimit;
}

function renderTopbar() {
  const select = document.getElementById('providerSelect');
  if (select) {
    const options = ['<option value="' + ALL_PROVIDERS + '">الجميع (كل الفريق)</option>'];
    state.providers.forEach((provider) => {
      if (!provider || provider.id == null) return;
      const label = provider.name ? String(provider.name) : ('مزوّد ' + provider.id);
      const off = provider.enabled === false;
      options.push(
        '<option value="' + escapeHtml(provider.id) + '"' + (off ? ' disabled' : '') + '>' +
        escapeHtml(label) + (off ? ' (معطّل)' : '') +
        '</option>'
      );
    });
    select.innerHTML = options.join('');
    const wanted = String(state.selection.providerId);
    const exists = Array.prototype.some.call(select.options, (option) => option.value === wanted);
    select.value = exists ? wanted : ALL_PROVIDERS;
    if (!exists) state.selection.providerId = ALL_PROVIDERS;
  }

  renderModelSelect();

  const groupToggle = document.getElementById('groupToggle');
  if (groupToggle) groupToggle.checked = !!state.settings.groupMode;

  const groupOn = !!state.settings.groupMode;
  if (select) select.disabled = groupOn || state.providers.length === 0;
  const modelSelect = document.getElementById('modelSelect');
  if (modelSelect) {
    modelSelect.disabled = groupOn || state.providers.length === 0 || state.selection.providerId === ALL_PROVIDERS;
  }

  updateTopbarSub();
  renderAgentChip();
  syncThinking();
  renderGroupButton();
}

function renderModelSelect() {
  const select = document.getElementById('modelSelect');
  if (!select) return;
  const provider = state.selection.providerId === ALL_PROVIDERS ? null : findProvider(state.selection.providerId);

  if (!provider) {
    select.innerHTML = '<option value="">تلقائي</option>';
    select.disabled = true;
    return;
  }

  const models = Array.isArray(provider.models) ? provider.models.filter((model) => model && model.id != null) : [];
  const options = ['<option value="">تلقائي (حسب المزوّد)</option>'];
  models.forEach((model) => {
    const label = model.name ? String(model.name) : String(model.id);
    options.push('<option value="' + escapeHtml(model.id) + '">' + escapeHtml(label) + '</option>');
  });
  select.innerHTML = options.join('');

  const current = state.selection.models[String(provider.id)];
  if (current && models.some((model) => String(model.id) === String(current))) {
    select.value = String(current);
  }
  select.disabled = !!state.settings.groupMode;
}

function updateTopbarSub() {
  const sub = document.getElementById('topbarSub');
  if (!sub) return;
  if (state.tab === 'admin') {
    sub.textContent = tr('لوحة الإدارة');
    return;
  }
  if (!state.providers.length) {
    sub.textContent = tr('ما فيه مزوّد بعد');
    return;
  }
  if (state.settings.groupMode) {
    sub.textContent = tr('وضع المجموعة مفعّل — كل المزوّدين يشاركون');
    return;
  }
  if (state.selection.providerId === ALL_PROVIDERS) {
    sub.textContent = tr('كل الفريق');
    return;
  }
  const provider = findProvider(state.selection.providerId);
  if (provider) {
    const models = Array.isArray(provider.models) ? provider.models.length : 0;
    sub.textContent = String(provider.name || tr('مزوّد')) + ' · ' + modelsCountText(models);
  } else {
    sub.textContent = tr('كل الفريق');
  }
}

/* ------------------------------------------------------------------
   Selection actions
   ------------------------------------------------------------------ */

function selectProvider(id) {
  if (id === ALL_PROVIDERS) {
    state.selection.providerId = ALL_PROVIDERS;
  } else {
    const provider = findProvider(id);
    if (!provider) return;
    if (provider.enabled === false) {
      toast('هذا المزوّد معطّل — فعّله من الإعدادات', 'error');
      return;
    }
    state.selection.providerId = provider.id;
  }
  ensureSelectionValid();
  renderTopbar();
  renderSidebarProviders();
  updateTopbarSub();
  closeDrawer();
}

function changeProvider(value) {
  selectProvider(value === ALL_PROVIDERS ? ALL_PROVIDERS : value);
}

function changeModel(value) {
  const provider = state.selection.providerId === ALL_PROVIDERS ? null : findProvider(state.selection.providerId);
  if (!provider) return;
  state.selection.models[String(provider.id)] = value || '';
  saveSelection();
}

async function toggleGroupMode(enabled, input) {
  if (input) input.disabled = true;
  const previous = !!state.settings.groupMode;
  state.settings.groupMode = !!enabled;
  renderTopbar();
  renderSidebarProviders();
  try {
    await saveSettings({ groupMode: !!enabled });
    toast(window.TurbooI18n
      ? window.TurbooI18n.t(enabled ? 'وضع المجموعة مفعّل' : 'وضع المجموعة متوقف')
      : (enabled ? 'وضع المجموعة مفعّل' : 'وضع المجموعة متوقف'), 'success');
  } catch (error) {
    state.settings.groupMode = previous;
    toast(errText(error), 'error');
  } finally {
    if (input) input.disabled = false;
    const topToggle = document.getElementById('groupToggle');
    if (topToggle) topToggle.checked = !!state.settings.groupMode;
    const settingsToggle = document.getElementById('settingsGroupMode');
    if (settingsToggle) {
      settingsToggle.checked = !!state.settings.groupMode;
      settingsToggle.disabled = false;
    }
    renderTopbar();
    renderSidebarProviders();
    updateTopbarSub();
  }
}

/* ------------------------------------------------------------------
   Chat rendering
   ------------------------------------------------------------------ */

function renderChat() {
  const empty = document.getElementById('emptyState');
  const hero = document.getElementById('chatHero');
  const messages = document.getElementById('messages');
  const composer = document.getElementById('composer');
  const enabled = enabledProviders();

  if (!state.providers.length) {
    state.emptyAction = 'add';
    setEmptyContent(
      'TuRbOoO AI',
      'هنا تجتمع كل مزوّداتك في محادثة واحدة — OpenAI، Anthropic، Gemini أو أي API متوافق. أضف مزوّدك الأول وابدأ.',
      'أضف مزوّدك الأول',
      'المفتاح يُخزَّن مشفّراً ولا يظهر في الواجهة.'
    );
    if (empty) empty.hidden = false;
    if (hero) hero.hidden = true;
    if (messages) {
      messages.hidden = true;
      messages.innerHTML = '';
    }
    if (composer) composer.hidden = true;
    return;
  }

  if (!enabled.length) {
    state.emptyAction = 'settings';
    setEmptyContent(
      'كل المزوّدين معطّلين',
      'فعّل مزوّداً واحداً على الأقل، أو أضف مزوّداً جديداً، لتبدأ المحادثة.',
      'إدارة المزوّدين',
      'تقدر تفعّل أي مزوّد أو تعدّله من الإعدادات.'
    );
    if (empty) empty.hidden = false;
    if (hero) hero.hidden = true;
    if (messages) {
      messages.hidden = true;
      messages.innerHTML = '';
    }
    if (composer) composer.hidden = true;
    return;
  }

  state.emptyAction = 'add';
  if (empty) empty.hidden = true;

  const showHero = state.messages.length === 0 && !state.sending;
  if (hero) hero.hidden = !showHero;
  if (messages) messages.hidden = showHero;
  if (composer) composer.hidden = false;

  renderMessages();
  renderComposerState();
}

function setEmptyContent(title, text, actionLabel, hint) {
  const titleNode = document.getElementById('emptyTitle');
  if (titleNode) titleNode.textContent = title;
  const textNode = document.getElementById('emptyText');
  if (textNode) textNode.textContent = text;
  const actionNode = document.getElementById('emptyAction');
  if (actionNode) actionNode.textContent = actionLabel;
  const hintNode = document.getElementById('emptyHint');
  if (hintNode) hintNode.textContent = hint;
}

function messageHtml(message) {
  if (!message) return '';

  if (message.role === 'error') {
    return '<div class="msg msg-error"><div class="msg-body">' +
      '<div class="bubble bubble-error" data-no-i18n>' + escapeHtml(message.content) + '</div>' +
      '</div></div>';
  }

  if (message.role === 'user') {
    return '<div class="msg msg-user">' +
      '<div class="bubble bubble-user" data-no-i18n>' + escapeHtml(message.content) + renderFiles(message.attachments) + '</div>' +
      '</div>';
  }

  const meta = message.meta || {};
  const badges = [];
  // The group badge is intentionally gone: the switch in the menu already shows
  // that state, and the reply should read as one clean answer.
  if (meta.mentioned) badges.push('<span class="badge badge-mention">استُدعي بالاسم</span>');
  if (meta.failover) badges.push('<span class="badge badge-failover">تحويل تلقائي</span>');
  const attempted = Number(meta.attempted);
  if (Number.isFinite(attempted) && attempted > 1) {
    badges.push('<span class="badge">' + escapeHtml(tr('محاولات: {n}', { n: attempted })) + '</span>');
  }

  // Only the answering agent's name is shown, and it sits under the reply.
  const providerName = meta.providerName || meta.provider || 'مزوّد';

  const errors = Array.isArray(meta.errors) && meta.errors.length
    ? '<div class="msg-errors">' + meta.errors.map((entry) => {
      const name = entry && entry.provider ? String(entry.provider) : '—';
      const kind = entry && entry.kind ? String(entry.kind) : 'other';
      const label = KIND_LABELS[kind] || kind;
      return '<span class="error-chip">' + escapeHtml(name) + ' · ' + escapeHtml(label) + '</span>';
    }).join('') + '</div>'
    : '';

  return '<div class="msg msg-assistant"><div class="msg-body">' +
    '<div class="bubble bubble-assistant" data-no-i18n>' + escapeHtml(message.content) + '</div>' +
    '<div class="msg-foot">' +
      '<span class="msg-agent">' + escapeHtml(providerName) + '</span>' +
      badges.join('') +
      (extractArtifact(message.content) ? '<button type="button" class="artifact-open" data-artifact="' + escapeHtml(message.id) + '">' + escapeHtml(tr('لوحة الإنشاء')) + '</button>' : '') +
    '</div>' +
    errors +
    '</div></div>';
}

function typingHtml() {
  return '<div class="msg msg-assistant msg-typing"><div class="msg-body">' +
    '<div class="bubble bubble-assistant typing-bubble" data-no-i18n>' +
      '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>' +
    '</div></div></div>';
}

function renderMessages() {
  const container = document.getElementById('messages');
  if (!container) return;
  if (container.hidden) {
    container.innerHTML = '';
    return;
  }
  let html = state.messages.map(messageHtml).join('');
  if (state.sending) html += typingHtml();
  container.innerHTML = html;
  scrollToBottom();
}

function scrollToBottom() {
  const container = document.getElementById('messages');
  if (!container) return;
  requestAnimationFrame(() => {
    container.scrollTop = container.scrollHeight;
  });
}

function renderComposerState() {
  const input = document.getElementById('composerInput');
  const send = document.getElementById('sendBtn');
  if (send) {
    const hasText = !!(input && input.value.trim());
    const canSend = (hasText || state.pending.length > 0) && !state.sending;
    send.disabled = !canSend;
    send.classList.toggle('is-waiting', state.sending);
    send.setAttribute('aria-busy', state.sending ? 'true' : 'false');
  }
}

function autosize() {
  const input = document.getElementById('composerInput');
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 180) + 'px';
}

/* ------------------------------------------------------------------
   Chat sending
   ------------------------------------------------------------------ */


/* ------------------------------------------------------------------
   Attachments: images, voice, location, files
   ------------------------------------------------------------------ */

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PENDING = 6;

function addPending(item) {
  if (state.pending.length >= MAX_PENDING) {
    toast(tr('الحد الأقصى 6 مرفقات للرسالة'), 'error');
    return;
  }
  if (item.size && item.size > MAX_FILE_BYTES) {
    toast(tr('حجم الملف كبير جداً (الحد 20 ميجابايت)'), 'error');
    return;
  }
  state.pending.push(item);
  renderPending();
}

function renderPending() {
  const box = document.getElementById('pendingFiles');
  if (!box) return;
  const items = state.pending;
  if (!items.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;
  box.innerHTML = items.map((item, index) => {
    const isImage = String(item.type || '').startsWith('image/') && item.url;
    const type = String(item.type || '');
    const icon = item.kind === 'location' ? '📍'
      : type.startsWith('audio/') ? '🎤'
      : type.startsWith('video/') ? '🎬'
      : type.indexOf('pdf') !== -1 ? '📕'
      : type.startsWith('image/') ? '🖼️'
      : '📄';
    const thumb = isImage ? '<img src="' + item.url + '" alt="" />' : '';
    const label = item.kind === 'location' ? tr('موقعي') : String(item.name || 'file');
    return '<span class="pending-item">' + thumb + '<span>' + icon + '</span>' +
      '<span class="pending-name">' + escapeHtml(label) + '</span>' +
      '<button type="button" data-remove-pending="' + index + '" aria-label="إزالة">✕</button></span>';
  }).join('');
  renderComposerState();
}

function removePending(index) {
  const item = state.pending[index];
  if (item && item.url) URL.revokeObjectURL(item.url);
  state.pending.splice(index, 1);
  renderPending();
}

async function uploadPending(items) {
  const out = [];
  for (const item of items) {
    if (item.kind === 'location') { out.push({ kind: 'location', lat: item.lat, lng: item.lng }); continue; }
    const res = await fetch(API_BASE + '/files', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': item.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(item.name || 'file'),
        'X-Turboo': '1',
      },
      body: item.file,
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new ApiError(body.error || 'upload_failed', body.message || '', res.status, body);
    }
    out.push(await res.json());
  }
  return out;
}

function renderFiles(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return '<div class="msg-files">' + list.map((item) => {
    if (!item) return '';
    if (item.kind === 'location') {
      const link = 'https://www.google.com/maps?q=' + item.lat + ',' + item.lng;
      return '<a class="msg-location" href="' + link + '" target="_blank" rel="noopener">📍 ' + escapeHtml(tr('موقعي')) + '</a>';
    }
    const src = API_BASE + '/files/' + encodeURIComponent(item.id);
    if (String(item.type || '').startsWith('image/')) {
      return '<img src="' + src + '" alt="' + escapeHtml(item.name || '') + '" loading="lazy" />';
    }
    if (String(item.type || '').startsWith('audio/')) {
      return '<audio controls preload="none" src="' + src + '"></audio>';
    }
    if (String(item.type || '').startsWith('video/')) {
      return '<video controls preload="metadata" src="' + src + '" class="msg-video"></video>';
    }
    return '<a class="msg-file-link" href="' + src + '" target="_blank" rel="noopener">📄 ' + escapeHtml(item.name || 'file') + '</a>';
  }).join('') + '</div>';
}

function closeAttachMenu() {
  const menu = document.getElementById('attachMenu');
  const button = document.getElementById('plusBtn');
  if (menu) menu.hidden = true;
  if (button) button.setAttribute('aria-expanded', 'false');
}

function pickFiles() {
  const input = document.getElementById('fileInput');
  if (input) input.click();
}

function onFilesPicked(event) {
  const input = event.target;
  Array.from(input.files || []).forEach((file) => {
    addPending({ file, name: file.name, type: file.type || 'application/octet-stream', size: file.size, url: String(file.type).startsWith('image/') ? URL.createObjectURL(file) : null });
  });
  input.value = '';
}

async function toggleVoice(button) {
  if (state.recorder) { state.recorder.stop(); return; }
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    toast(tr('المتصفح لا يدعم التسجيل الصوتي'), 'error');
    return;
  }
  if (!window.isSecureContext) {
    toast(tr('الميكروفون يحتاج اتصالاً آمناً (https أو localhost)'), 'error');
    return;
  }
  if (window.self !== window.top) {
    toast(tr('الميكروفون محجوب داخل الإطار — افتح الرابط في تبويب مستقل'), 'error');
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const recorder = new MediaRecorder(stream);
    const chunks = [];
    const hint = document.getElementById('voiceState');

    recorder.ondataavailable = (event) => { if (event.data && event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const type = recorder.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      state.recorder = null;
      if (button) button.classList.remove('is-rec');
      if (hint) hint.hidden = true;
      if (blob.size) addPending({ file: blob, name: 'voice-' + Date.now() + (type.indexOf('mp4') !== -1 ? '.m4a' : '.webm'), type, size: blob.size });
    };

    recorder.start();
    state.recorder = recorder;
    if (button) button.classList.add('is-rec');
    if (hint) { hint.hidden = false; hint.textContent = tr('جارٍ التسجيل… اضغط لإيقاف'); }
  } catch (error) {
    const name = error && error.name ? error.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      toast(tr('تم رفض إذن الميكروفون — اسمح به من إعدادات المتصفح، أو أرفق ملفاً صوتياً بدلاً من التسجيل'), 'error');
    } else if (name === 'NotFoundError') {
      toast(tr('لا يوجد ميكروفون متاح على هذا الجهاز'), 'error');
    } else if (name === 'NotReadableError') {
      toast(tr('الميكروفون مشغول بتطبيق آخر'), 'error');
    } else {
      toast(tr('تعذّر الوصول إلى الميكروفون'), 'error');
    }
  }
}

function shareLocation() {
  if (!navigator.geolocation) {
    toast(tr('المتصفح لا يدعم تحديد الموقع'), 'error');
    return;
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => addPending({ kind: 'location', lat: pos.coords.latitude, lng: pos.coords.longitude, name: 'location' }),
    () => toast(tr('تعذّر تحديد الموقع — تحقق من الإذن'), 'error'),
    { timeout: 10000, enableHighAccuracy: false },
  );
}


/* ------------------------------------------------------------------
   Response modes + creator artifact panel
   ------------------------------------------------------------------ */

const ART_LANGS = ['html', 'svg', 'markdown', 'md'];

/** First usable code block in a reply, if it looks like a deliverable. */
function extractArtifact(text) {
  const match = /```([a-zA-Z0-9]*)\n([\s\S]*?)```/.exec(String(text || ''));
  if (!match) return null;
  const lang = String(match[1] || '').toLowerCase();
  if (lang && ART_LANGS.indexOf(lang) === -1) return null;
  if (!lang && state.mode !== 'create') return null;
  const code = match[2].trim();
  if (!code) return null;
  return { lang: lang || 'text', code: code };
}

function setMode(mode, persist) {
  state.mode = mode === 'create' ? 'create' : 'chat';
  const chatBtn = document.getElementById('modeChat');
  const createBtn = document.getElementById('modeCreate');
  if (chatBtn) chatBtn.classList.toggle('is-active', state.mode === 'chat');
  if (createBtn) createBtn.classList.toggle('is-active', state.mode === 'create');
  if (persist !== false) {
    try { localStorage.setItem('turboo.mode', state.mode); } catch (error) { /* storage blocked */ }
  }
  renderAgentChip();
}

function openArtifact(id) {
  const message = state.messages.find((item) => item.id === id);
  const art = message && extractArtifact(message.content);
  if (!art) return;
  state.artifact = art;

  const panel = document.getElementById('artifactPanel');
  const frame = document.getElementById('artifactFrame');
  const code = document.getElementById('artifactCode');
  const title = document.getElementById('artifactTitle');

  if (title) title.textContent = art.lang === 'html' ? 'صفحة HTML' : art.lang === 'svg' ? 'رسم SVG' : 'مستند';
  const isWeb = art.lang === 'html' || art.lang === 'svg';
  if (isWeb) {
    frame.srcdoc = art.lang === 'svg'
      ? '<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;background:#fff">' + art.code + '</body>'
      : art.code;
    frame.hidden = false;
    if (code) code.hidden = true;
  } else {
    if (code) { code.textContent = art.code; code.hidden = false; }
    frame.hidden = true;
  }
  if (panel) panel.hidden = false;
}

function closeArtifact() {
  const panel = document.getElementById('artifactPanel');
  if (panel) panel.hidden = true;
}

async function copyArtifact() {
  if (!state.artifact) return;
  try {
    await navigator.clipboard.writeText(state.artifact.code);
    toast(tr('تم النسخ'), 'success');
  } catch (error) {
    toast(tr('تعذّر النسخ'), 'error');
  }
}

function downloadArtifact() {
  if (!state.artifact) return;
  const ext = { html: 'html', svg: 'svg', markdown: 'md', md: 'md' }[state.artifact.lang] || 'txt';
  const blob = new Blob([state.artifact.code], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'turboo-artifact.' + ext;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}


/* ---------- change password (settings) ---------- */

async function handlePasswordChange(event) {
  if (event) event.preventDefault();
  const current = getValue('currentPassword');
  const next = getValue('newPassword');
  const confirm = getValue('confirmPassword');
  const error = document.getElementById('passwordError');
  const fail = (message) => {
    if (error) { error.textContent = message; error.hidden = false; }
    return false;
  };
  if (error) error.hidden = true;

  if (!current) return fail(tr('أدخل كلمة المرور الحالية'));
  if (next.length < 8) return fail(tr('كلمة المرور 8 أحرف على الأقل'));
  if (next !== confirm) return fail(tr('تأكيد كلمة المرور غير مطابق'));

  const button = document.getElementById('passwordSubmit');
  setBusy(button, true, 'جارٍ الحفظ…');
  try {
    await api('/auth/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
    setValue('currentPassword', '');
    setValue('newPassword', '');
    setValue('confirmPassword', '');
    toast(tr('تم تغيير كلمة المرور'), 'success');
  } catch (err) {
    fail(errText(err));
  } finally {
    setBusy(button, false);
  }
}


/* ---------- show / hide password ---------- */

function bindPasswordToggles() {
  document.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-pw]');
    if (!btn) return;
    const input = document.getElementById(btn.getAttribute('data-pw'));
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? '🙈' : '👁';
    btn.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
    input.focus({ preventScroll: true });
  });
}

function bindModeEvents() {
  on('modeChat', 'click', () => setMode('chat'));
  on('modeCreate', 'click', () => setMode('create'));
  on('artifactClose', 'click', closeArtifact);
  on('artifactCopy', 'click', copyArtifact);
  on('artifactDownload', 'click', downloadArtifact);
  on('artifactPreview', 'click', () => {
    const art = state.artifact;
    if (!art) return;
    const frame = document.getElementById('artifactFrame');
    const code = document.getElementById('artifactCode');
    const showFrame = frame.hidden;
    if (showFrame) {
      frame.hidden = false;
      if (code) code.hidden = true;
    } else {
      frame.hidden = true;
      if (code) { code.textContent = art.code; code.hidden = false; }
    }
  });

  const messages = document.getElementById('messages');
  if (messages) {
    messages.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-artifact]');
      if (btn) openArtifact(btn.getAttribute('data-artifact'));
    });
  }

  try {
    const saved = localStorage.getItem('turboo.mode');
    if (saved === 'create') setMode('create', false);
    else setMode('chat', false);
  } catch (error) {
    setMode('chat', false);
  }
}

function buildChatPayload() {
  const groupMode = !!state.settings.groupMode;
  let providerId = state.selection.providerId;
  if (providerId !== ALL_PROVIDERS) providerId = Number(providerId) || ALL_PROVIDERS;

  const history = state.messages
    .filter((message) => message && (message.role === 'user' || message.role === 'assistant'))
    .map((message) => {
      const out = { role: message.role, content: String(message.content == null ? '' : message.content) };
      if (Array.isArray(message.attachments) && message.attachments.length) {
        out.attachments = message.attachments.filter((a) => a && a.id).map((a) => ({ id: a.id, name: a.name, type: a.type }));
      }
      return out;
    });

  let model = null;
  if (!groupMode && providerId !== ALL_PROVIDERS) {
    const provider = findProvider(providerId);
    if (provider) model = state.selection.models[String(provider.id)] || null;
  }

  return {
    messages: history,
    providerId: groupMode ? ALL_PROVIDERS : providerId,
    model: groupMode ? null : model,
    groupMode: groupMode,
    mode: state.mode === 'create' ? 'create' : 'chat'
  };
}

/** Compact usage indicator: tokens spent, share of the quota, hours worked. */
function renderUsage(usage) {
  const bar = document.getElementById('usageBar');
  if (!bar || !usage) return;
  state.usage = usage;
  bar.hidden = false;

  const total = Number(usage.total) || 0;
  const tokens = total >= 1000 ? (total / 1000).toFixed(1) + 'K' : String(total);
  const percent = Number(usage.percent) || 0;
  const hours = Number(usage.hours) || 0;

  const t = document.getElementById('usageTokens');
  const p = document.getElementById('usagePercent');
  const h = document.getElementById('usageHours');
  if (t) t.textContent = tr('{t} رمز', { t: tokens });
  if (p) p.textContent = tr('{p}% من الحصة', { p: percent.toFixed(1) });
  if (h) h.textContent = tr('{h} ساعة', { h: hours.toFixed(1) });

  const fill = document.getElementById('usageMeterFill');
  if (fill) fill.style.width = Math.max(0, Math.min(100, percent)) + '%';

  bar.title = tr('{t} رمز من أصل {q}', { t: total.toLocaleString('en-US'), q: Number(usage.quota || 0).toLocaleString('en-US') });
}

async function refreshUsage() {
  try {
    const usage = await api('/usage');
    renderUsage(usage);
  } catch (error) {
    /* the indicator is optional: never break the chat over it */
  }
}

async function sendMessage() {
  const input = document.getElementById('composerInput');
  if (!input) return;
  const text = input.value.trim();
  const pending = state.pending.slice();
  if ((!text && !pending.length) || state.sending) return;
  if (!enabledProviders().length) {
    toast('أضف مزوّداً أولاً', 'error');
    return;
  }

  let uploaded = [];
  if (pending.length) {
    try {
      uploaded = await uploadPending(pending);
    } catch (error) {
      toast(errText(error), 'error');
      return;
    }
  }

  const location = uploaded.find((item) => item && item.kind === 'location');
  let content = text;
  if (location) {
    const link = 'https://www.google.com/maps?q=' + location.lat + ',' + location.lng;
    content = (content ? content + '\n' : '') + tr('موقعي') + ': ' + link;
  }

  state.pending = [];
  renderPending();

  state.messages.push({ id: uid(), role: 'user', content: content, attachments: uploaded.filter((item) => item && item.id) });
  input.value = '';
  autosize();
  state.sending = true;
  renderChat();
  renderComposerState();

  try {
    const data = await api('/chat', { method: 'POST', body: buildChatPayload() });
    const content = data && typeof data.content === 'string' ? data.content : '';
    state.messages.push({
      id: uid(),
      role: 'assistant',
      content: content,
      meta: {
        provider: data ? data.provider : null,
        providerName: data ? (data.providerName || data.provider || 'مزوّد') : 'مزوّد',
        model: data ? data.model : null,
        failover: !!(data && data.failover),
        mentioned: !!(data && data.mentioned),
        mentionToken: data ? data.mentionToken : null,
        group: !!(data && data.group),
        attempted: data && Number.isFinite(Number(data.attempted)) ? Number(data.attempted) : 1,
        errors: data && Array.isArray(data.errors) ? data.errors : []
      }
    });
    refreshUsage();
  } catch (error) {
    if (error.code === 'site_closed') {
      showClosed();
      return;
    }
    if (error.code === 'unauthorized') return;
    state.messages.push({ id: uid(), role: 'error', content: errText(error) });
  } finally {
    state.sending = false;
    renderChat();
    renderComposerState();
    if (state.view === 'app' && input && !input.disabled) {
      try {
        input.focus();
      } catch (error) {
        /* ignore */
      }
    }
  }
}

/* ------------------------------------------------------------------
   Modals
   ------------------------------------------------------------------ */

function syncModals() {
  const root = document.getElementById('modalRoot');
  if (!root) return;
  $$('.modal', root).forEach((modal) => {
    const index = modalStack.indexOf(modal.id);
    modal.hidden = index !== modalStack.length - 1 || index === -1;
    modal.style.zIndex = String(index >= 0 ? index + 2 : 1);
  });
  const visible = modalStack.length > 0;
  root.hidden = !visible;
  document.body.classList.toggle('modal-open', visible);
}

function showModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  // A modal must own the screen: close the quick menu and the drawer first.
  setQuickMenu(false);
  try { closeDrawer(); } catch (error) { /* not mounted yet */ }
  const index = modalStack.indexOf(id);
  if (index !== -1) modalStack.splice(index, 1);
  modalStack.push(id);
  syncModals();
  try {
    modal.focus({ preventScroll: true });
  } catch (error) {
    /* older browsers */
  }
}

function hideModal(id) {
  const index = modalStack.indexOf(id);
  if (index !== -1) modalStack.splice(index, 1);
  syncModals();
}

function closeTopModal() {
  const topId = modalStack[modalStack.length - 1];
  if (!topId) return;
  if (topId === 'confirmModal') {
    const cancel = state.confirmCancel;
    state.confirmCancel = null;
    if (cancel) cancel();
    return;
  }
  hideModal(topId);
}

function closeAllModals() {
  modalStack.length = 0;
  syncModals();
  if (state.confirmCancel) {
    const cancel = state.confirmCancel;
    state.confirmCancel = null;
    cancel();
  }
}

function confirmDialog(options) {
  const opts = options || {};
  return new Promise((resolve) => {
    const modal = document.getElementById('confirmModal');
    const ok = document.getElementById('confirmOk');
    const cancel = document.getElementById('confirmCancel');
    const title = document.getElementById('confirmTitle');
    const text = document.getElementById('confirmText');
    if (!modal || !ok || !cancel) {
      resolve(false);
      return;
    }
    if (title) title.textContent = opts.title || 'تأكيد';
    if (text) text.textContent = opts.message || '';
    ok.textContent = opts.confirmLabel || 'تأكيد';
    ok.classList.toggle('btn-danger', opts.danger !== false);
    ok.classList.toggle('btn-primary', opts.danger === false);

    const finish = (value) => {
      ok.removeEventListener('click', onOk);
      cancel.removeEventListener('click', onCancel);
      state.confirmCancel = null;
      hideModal('confirmModal');
      resolve(value);
    };
    const onOk = () => finish(true);
    const onCancel = () => finish(false);
    state.confirmCancel = () => finish(false);
    ok.addEventListener('click', onOk);
    cancel.addEventListener('click', onCancel);
    showModal('confirmModal');
  });
}

/* ------------------------------------------------------------------
   Drawer (mobile sidebar)
   ------------------------------------------------------------------ */

function openDrawer() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('drawerBackdrop');
  if (!sidebar) return;
  sidebar.classList.add('is-open');
  if (backdrop) backdrop.hidden = false;
  document.body.classList.add('drawer-open');
  const close = document.getElementById('sidebarClose');
  if (close) close.focus({ preventScroll: true });
}

function closeDrawer() {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('drawerBackdrop');
  if (sidebar) sidebar.classList.remove('is-open');
  if (backdrop) backdrop.hidden = true;
  document.body.classList.remove('drawer-open');
}

/* ------------------------------------------------------------------
   Auth
   ------------------------------------------------------------------ */

function showAuthError(message) {
  const box = document.getElementById('authError');
  if (!box) return;
  box.textContent = message || '';
  box.hidden = !message;
}

const AUTH_MODES = ['login', 'signup', 'verify', 'forgot', 'reset'];

function switchAuthMode(mode) {
  state.authMode = AUTH_MODES.includes(mode) ? mode : 'login';
  showAuthError('');
  renderAuth();
}

function renderAuth() {
  const mode = AUTH_MODES.includes(state.authMode) ? state.authMode : 'login';
  const panels = {
    login: 'loginForm', signup: 'signupForm', verify: 'verifyForm',
    forgot: 'forgotForm', reset: 'resetForm',
  };
  Object.keys(panels).forEach((key) => {
    const node = document.getElementById(panels[key]);
    if (node) node.hidden = key !== mode;
  });
  const isLogin = mode === 'login';
  const tabs = document.querySelector('.auth-tabs');
  if (tabs) tabs.hidden = mode !== 'login' && mode !== 'signup';

  $$('.auth-tab').forEach((tab) => {
    const active = tab.getAttribute('data-auth-mode') === state.authMode;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', active ? 'true' : 'false');
  });

  const signupOpen = state.config.signupOpen !== false;
  const note = document.getElementById('signupNote');
  if (note) note.hidden = signupOpen;
  const signupSubmit = document.getElementById('signupSubmit');
  if (signupSubmit) signupSubmit.disabled = !signupOpen;

  if (isLogin) {
    const email = document.getElementById('loginEmail');
    if (email && state.view === 'auth') email.focus({ preventScroll: true });
  }
  if (mode === 'verify') {
    const code = document.getElementById('verifyCode');
    if (code) { code.value = ''; code.focus({ preventScroll: true }); }
  }
  if (mode === 'forgot') {
    const email = document.getElementById('forgotEmail');
    if (email) { email.value = state.pendingEmail || ''; email.focus({ preventScroll: true }); }
  }
}


/* ---------- e-mail verification & password reset ---------- */

function devCodeNote(data) {
  if (data && data.mailUnavailable) {
    showAuthError(tr('البريد غير مهيّأ — اطلب رمز التحقق من مدير الموقع'));
    return true;
  }
  if (data && data.devCode) {
    showAuthError(tr('البريد غير مهيّأ — رمز التجربة:') + ' ' + data.devCode);
    return true;
  }
  return false;
}

async function afterAuth(data) {
  const user = data && data.user ? data.user : null;
  if (!user) throw new ApiError('unknown', '', 500, null);
  state.user = user;
  state.config.user = user;
  state.pendingEmail = '';
  await enterApp();
}

async function handleVerify(event) {
  if (event) event.preventDefault();
  const code = getValue('verifyCode').trim();
  const email = state.pendingEmail || getValue('loginEmail').trim();
  if (!email) { switchAuthMode('login'); return; }
  if (!/^\d{4,8}$/.test(code)) { showAuthError(tr('أدخل الرمز المكوّن من 6 أرقام')); return; }
  const button = document.getElementById('verifySubmit');
  setBusy(button, true, 'جارٍ التحقق…');
  try {
    const data = await api('/auth/verify', { method: 'POST', body: { email: email, code: code } });
    showAuthError('');
    await afterAuth(data);
  } catch (error) {
    showAuthError(errText(error));
  } finally {
    setBusy(button, false);
  }
}

async function handleResend() {
  const email = state.pendingEmail;
  if (!email) { switchAuthMode('login'); return; }
  try {
    const data = await api('/auth/resend', { method: 'POST', body: { email: email } });
    if (!devCodeNote(data)) showAuthError(tr('أُرسل رمز جديد إلى بريدك.'));
  } catch (error) {
    showAuthError(errText(error));
  }
}

async function handleForgot(event) {
  if (event) event.preventDefault();
  const email = getValue('forgotEmail').trim();
  if (!email) { showAuthError(tr('اكتب إيميل صحيح')); return; }
  const button = document.getElementById('forgotSubmit');
  setBusy(button, true, 'جارٍ الإرسال…');
  try {
    const data = await api('/auth/forgot', { method: 'POST', body: { email: email } });
    state.pendingEmail = email;
    switchAuthMode('reset');
    if (!devCodeNote(data)) showAuthError(tr('إن كان الإيميل مسجّلاً فسيصلك رمز لإعادة التعيين.'));
  } catch (error) {
    showAuthError(errText(error));
  } finally {
    setBusy(button, false);
  }
}

async function handleReset(event) {
  if (event) event.preventDefault();
  const code = getValue('resetCode').trim();
  const password = getValue('resetPassword');
  const email = state.pendingEmail || '';
  if (!email) { switchAuthMode('forgot'); return; }
  if (!/^\d{4,8}$/.test(code)) { showAuthError(tr('أدخل الرمز المكوّن من 6 أرقام')); return; }
  if (password.length < 8) { showAuthError(tr('كلمة المرور 8 أحرف على الأقل')); return; }
  const button = document.getElementById('resetSubmit');
  setBusy(button, true, 'جارٍ التغيير…');
  try {
    const data = await api('/auth/reset', { method: 'POST', body: { email: email, code: code, password: password } });
    showAuthError('');
    await afterAuth(data);
  } catch (error) {
    showAuthError(errText(error));
  } finally {
    setBusy(button, false);
  }
}

async function handleLogin(event) {
  if (event) event.preventDefault();
  const email = getValue('loginEmail').trim();
  const password = getValue('loginPassword');
  if (!email || !password) {
    showAuthError('أدخل الإيميل وكلمة المرور');
    return;
  }
  const button = document.getElementById('loginSubmit');
  setBusy(button, true, 'جارٍ الدخول…');
  try {
    const data = await api('/auth/login', { method: 'POST', body: { email: email, password: password } });
    if (!data || !data.user) throw new ApiError('bad_credentials', '', 401, null);
    showAuthError('');
    setValue('loginPassword', '');
    await afterAuth(data);
  } catch (error) {
    showAuthError(errText(error));
  } finally {
    setBusy(button, false);
  }
}

async function handleSignup(event) {
  if (event) event.preventDefault();
  const email = getValue('signupEmail').trim();
  const password = getValue('signupPassword');
  if (!email) {
    showAuthError('اكتب إيميل صحيح');
    return;
  }
  if (password.length < 8) {
    showAuthError(ERROR_MESSAGES.weak_password);
    return;
  }
  const button = document.getElementById('signupSubmit');
  setBusy(button, true, 'جارٍ الإنشاء…');
  try {
    const data = await api('/auth/signup', { method: 'POST', body: { email: email, password: password } });
    if (!data || !data.user) throw new ApiError('unknown', '', 500, null);
    state.pendingEmail = data.user.email;
    setValue('signupPassword', '');
    switchAuthMode('verify');
    devCodeNote(data);
  } catch (error) {
    showAuthError(errText(error));
  } finally {
    setBusy(button, false);
  }
}

async function logout(button) {
  if (button) setBusy(button, true, 'جارٍ الخروج…');
  try {
    await api('/auth/logout', { method: 'POST' });
  } catch (error) {
    /* even if the request fails, clear the local session UI */
  }
  resetApp();
  closeAllModals();
  closeDrawer();
  showScreen('auth');
  showAuthError('');
  setValue('loginEmail', '');
  setValue('loginPassword', '');
  setValue('signupEmail', '');
  setValue('signupPassword', '');
  if (button) setBusy(button, false);
  toast('تم تسجيل الخروج', 'info');
}

/* ------------------------------------------------------------------
   Settings
   ------------------------------------------------------------------ */

async function openSettings() {
  closeDrawer();
  renderSettings();
  showModal('settingsModal');

  const okProviders = await refreshProviders();
  if (okProviders) {
    ensureSelectionValid();
    renderAll();
    renderSettings();
  }
  const okSettings = await refreshSettings();
  if (okSettings) {
    renderTopbar();
    renderSettings();
  }
}

function renderSettings() {
  const email = document.getElementById('settingsEmail');
  if (email) email.textContent = state.user ? String(state.user.email || '—') : '—';
  const role = document.getElementById('settingsRole');
  if (role) role.textContent = state.user ? (ROLE_LABELS[state.user.role] || 'مستخدم') : 'مستخدم';
  const avatar = document.getElementById('settingsAvatar');
  if (avatar) avatar.textContent = initial(state.user ? state.user.email : '');

  const group = document.getElementById('settingsGroupMode');
  if (group) {
    group.checked = !!state.settings.groupMode;
    group.disabled = false;
  }

  const atLimit = state.providers.length >= state.providerLimit;
  const count = document.getElementById('settingsProviderCount');
  if (count) {
    count.textContent = tr('{n} من {max}', { n: state.providers.length, max: state.providerLimit })
      + (atLimit ? tr(' · وصلت للحد الأقصى') : '');
  }

  /* Keep the add button clickable so the 6-provider limit message can be shown. */
  const addButton = document.getElementById('settingsAddProvider');
  if (addButton) addButton.classList.toggle('is-disabled-hint', atLimit);

  const list = document.getElementById('settingsProviders');
  if (!list) return;

  if (!state.providers.length) {
    list.innerHTML = '<div class="empty-note">ما عندك مزوّدين بعد. أضف أول مزوّد وابدأ المحادثة.</div>';
    return;
  }

  list.innerHTML = state.providers.map((provider) => {
    const models = Array.isArray(provider.models) ? provider.models.length : 0;
    const primary = !!provider.primary;
    const off = provider.enabled === false;
    const label = provider.name ? String(provider.name) : ('مزوّد ' + provider.id);
    return '<article class="provider-card" data-provider-card="' + escapeHtml(provider.id) + '">' +
      '<div class="provider-card-head">' +
        '<div class="provider-avatar">' + escapeHtml(initial(label)) + '</div>' +
        '<div class="provider-card-text">' +
          '<div class="provider-card-title">' +
            '<strong>' + escapeHtml(label) + '</strong>' +
            (primary ? '<span class="badge badge-primary">أساسي ★</span>' : '') +
            '<span class="badge">' + escapeHtml(FORMAT_BADGES[provider.format] || provider.format || '—') + '</span>' +
            (off ? '<span class="badge badge-off">معطّل</span>' : '') +
          '</div>' +
          '<div class="provider-card-meta">' +
            '<span class="masked" dir="ltr">' + escapeHtml(provider.apiKeyMasked || '—') + '</span>' +
            '<span class="dot-sep">·</span>' +
            '<span>' + escapeHtml(modelsCountText(models)) + '</span>' +
          '</div>' +
          '<div class="provider-card-url" dir="ltr">' + escapeHtml(provider.baseURL || '') + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="provider-card-actions">' +
        '<button type="button" class="btn btn-ghost btn-xs" data-action="edit" data-id="' + escapeHtml(provider.id) + '">تعديل</button>' +
        '<button type="button" class="btn btn-ghost btn-xs" data-action="test" data-id="' + escapeHtml(provider.id) + '">اختبار</button>' +
        (primary ? '' : '<button type="button" class="btn btn-ghost btn-xs" data-action="primary" data-id="' + escapeHtml(provider.id) + '">تعيين كأساسي</button>') +
        '<button type="button" class="btn btn-ghost btn-xs btn-danger-ghost" data-action="delete" data-id="' + escapeHtml(provider.id) + '">حذف</button>' +
      '</div>' +
      '<div class="provider-test" data-test-for="' + escapeHtml(provider.id) + '" hidden></div>' +
    '</article>';
  }).join('');
}

/* ------------------------------------------------------------------
   Provider editor
   ------------------------------------------------------------------ */

function openProviderEditorForNew() {
  if (state.providers.length >= state.providerLimit) {
    toast('الحد الأقصى ' + state.providerLimit + ' مزوّدين في هذه المرحلة', 'error');
    return;
  }
  openProviderEditor(null);
}

function openProviderEditor(providerId) {
  const provider = providerId == null ? null : findProvider(providerId);
  if (providerId != null && !provider) return;

  state.editor = {
    providerId: provider ? provider.id : null,
    models: [],
    saving: false,
    picker: [],
    pickerQuery: ''
  };

  const title = document.getElementById('providerModalTitle');
  if (title) title.textContent = provider ? 'تعديل المزوّد' : 'إضافة مزوّد';

  setValue('pName', provider ? provider.name || '' : '');
  setValue('pFormat', provider && FORMAT_LABELS[provider.format] ? provider.format : 'openai');
  setValue('pBaseURL', provider ? provider.baseURL || '' : '');
  setValue('pApiKey', '');
  setChecked('pEnabled', provider ? provider.enabled !== false : true);
  setChecked('pPrimary', provider ? !!provider.primary : state.providers.length === 0);

  const apiKey = document.getElementById('pApiKey');
  if (apiKey) apiKey.placeholder = provider ? 'اتركه فارغاً للإبقاء على المفتاح الحالي' : 'sk-…';
  const help = document.getElementById('pApiKeyHelp');
  if (help) {
    help.textContent = provider
      ? 'عند التعديل، اتركه فارغاً للإبقاء على المفتاح الحالي.'
      : 'المفتاح يُخزَّن مشفّراً ولا يظهر بعد الحفظ.';
  }

  // Fetching works before saving too: the endpoint accepts the typed credentials.
  const fetchButton = document.getElementById('pFetchModels');
  if (fetchButton) fetchButton.hidden = false;
  hideModelsPicker();

  state.editor.models = provider && Array.isArray(provider.models)
    ? provider.models
      .filter((model) => model && model.id != null)
      .map((model) => ({
        id: String(model.id),
        name: String(model.name || model.id),
        maxTokens: Number(model.maxTokens) > 0 ? Number(model.maxTokens) : MAX_TOKENS_DEFAULT
      }))
    : [];

  renderModelRows();
  setProviderError('');
  showModal('providerModal');

  const nameInput = document.getElementById('pName');
  if (nameInput) {
    nameInput.focus({ preventScroll: true });
    if (nameInput.select) nameInput.select();
  }
}

function setProviderError(message) {
  const box = document.getElementById('providerError');
  if (!box) return;
  box.textContent = message || '';
  box.hidden = !message;
}

function renderModelRows() {
  const list = document.getElementById('pModels');
  if (!list) return;
  const models = state.editor.models;
  if (!models.length) {
    list.innerHTML = '<p class="models-empty">ما أضفت موديلات بعد — أضف موديلاً واحداً على الأقل.</p>';
    return;
  }
  list.innerHTML = models.map((model, index) =>
    '<div class="model-row" data-model-index="' + index + '">' +
      '<input class="input model-id" type="text" dir="ltr" spellcheck="false" data-model-field="id" value="' + escapeHtml(model.id) + '" placeholder="model-id" aria-label="معرّف الموديل" />' +
      '<input class="input model-name" type="text" data-model-field="name" value="' + escapeHtml(model.name) + '" placeholder="الاسم الظاهر" aria-label="اسم الموديل" />' +
      '<input class="input model-max" type="number" min="1" step="1" data-model-field="maxTokens" value="' + escapeHtml(model.maxTokens) + '" placeholder="4096" aria-label="أقصى عدد توكنات" />' +
      '<button type="button" class="icon-btn model-remove" data-remove-model="' + index + '" aria-label="حذف الموديل">' +
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>' +
      '</button>' +
    '</div>'
  ).join('');
}

function addModelRow(focusNew) {
  state.editor.models.push({ id: '', name: '', maxTokens: MAX_TOKENS_DEFAULT });
  renderModelRows();
  if (focusNew) {
    const rows = $$('#pModels .model-row');
    const last = rows[rows.length - 1];
    const input = last ? last.querySelector('[data-model-field="id"]') : null;
    if (input) input.focus({ preventScroll: true });
  }
}

/**
 * Ask the provider for its full model catalogue, then let the user pick some or
 * all of them. Works before the provider is saved: the endpoint accepts the
 * credentials currently typed into the form.
 */
async function fetchProviderModels() {
  const button = document.getElementById('pFetchModels');
  const format = getValue('pFormat') || 'openai';
  const baseURL = getValue('pBaseURL').trim();
  const apiKey = getValue('pApiKey').trim();

  if (!baseURL) {
    toast('أدخل عنوان الـ API (Base URL) أولاً', 'error');
    return;
  }
  if (!apiKey && state.editor.providerId == null) {
    toast('أدخل مفتاح الـ API أولاً لجلب الموديلات', 'error');
    return;
  }

  setBusy(button, true, 'جارٍ الجلب…');
  try {
    const data = await api('/providers/models', {
      method: 'POST',
      body: {
        format: format,
        baseURL: baseURL,
        apiKey: apiKey,
        providerId: state.editor.providerId
      }
    });

    const models = data && Array.isArray(data.models) ? data.models : [];
    if (!models.length) {
      toast('المزوّد ما رجّع أي موديل', 'info');
      return;
    }

    const added = new Set(state.editor.models.map((model) => String(model.id)));
    state.editor.picker = models
      .map((model) => {
        const id = String((model && model.id) || '');
        return {
          id: id,
          name: String((model && model.name) || id),
          selected: !!id && !added.has(id)
        };
      })
      .filter((model) => model.id);

    state.editor.pickerQuery = '';
    const search = document.getElementById('pPickerSearch');
    if (search) search.value = '';

    renderModelsPicker();
    showModelsPicker();
    toast(tr('تم جلب {n} موديل — اختر ما تريد', { n: state.editor.picker.length }), 'success');
  } catch (error) {
    toast(errText(error), 'error');
  } finally {
    setBusy(button, false);
  }
}

function showModelsPicker() {
  const box = document.getElementById('pModelsPicker');
  if (box) box.hidden = false;
}

function hideModelsPicker() {
  const box = document.getElementById('pModelsPicker');
  if (box) box.hidden = true;
  state.editor.picker = [];
  state.editor.pickerQuery = '';
}

function visiblePickerModels() {
  const query = (state.editor.pickerQuery || '').trim().toLowerCase();
  if (!query) return state.editor.picker;
  return state.editor.picker.filter((model) =>
    model.id.toLowerCase().indexOf(query) !== -1 || model.name.toLowerCase().indexOf(query) !== -1);
}

function renderModelsPicker() {
  const list = document.getElementById('pPickerList');
  const title = document.getElementById('pPickerTitle');
  if (title) title.textContent = tr('الموديلات المتاحة ({n})', { n: state.editor.picker.length });
  if (!list) return;

  const rows = visiblePickerModels();
  if (!rows.length) {
    list.innerHTML = '<p class="models-empty">لا يوجد موديل مطابق.</p>';
    updatePickerCount();
    return;
  }

  const added = new Set(state.editor.models.map((model) => String(model.id)));
  list.innerHTML = rows.map((model) => {
    const already = added.has(model.id);
    return '<label class="picker-row' + (already ? ' is-added' : '') + '" data-picker-id="' + escapeHtml(model.id) + '">' +
      '<input type="checkbox" class="picker-check"' + (model.selected && !already ? ' checked' : '') + (already ? ' disabled' : '') + ' />' +
      '<span class="picker-id" dir="ltr">' + escapeHtml(model.id) + '</span>' +
      '<span class="picker-name">' + escapeHtml(model.name) + '</span>' +
      (already ? '<span class="picker-tag">مضاف</span>' : '') +
    '</label>';
  }).join('');

  updatePickerCount();
}

function updatePickerCount() {
  const box = document.getElementById('pPickerCount');
  if (!box) return;
  const added = new Set(state.editor.models.map((model) => String(model.id)));
  const available = state.editor.picker.filter((model) => !added.has(model.id));
  const selected = available.filter((model) => model.selected).length;
  box.textContent = tr('{sel} محدد من {n} متاح', { sel: selected, n: available.length });

  const addButton = document.getElementById('pPickerAdd');
  if (addButton) {
    addButton.textContent = selected ? ('إضافة ' + selected + ' موديل') : 'إضافة المحدد';
    addButton.disabled = selected === 0;
  }
}

function setPickerModelSelected(id, selected) {
  const model = state.editor.picker.find((item) => item.id === id);
  if (model) model.selected = selected;
  updatePickerCount();
}

function setPickerAll(selected) {
  const added = new Set(state.editor.models.map((model) => String(model.id)));
  visiblePickerModels().forEach((model) => {
    if (!added.has(model.id)) model.selected = selected;
  });
  renderModelsPicker();
}

function addPickedModels() {
  const added = new Set(state.editor.models.map((model) => String(model.id)));
  let count = 0;

  state.editor.picker.forEach((model) => {
    if (!model.selected || added.has(model.id)) return;
    added.add(model.id);
    state.editor.models.push({
      id: model.id,
      name: model.name,
      maxTokens: MAX_TOKENS_DEFAULT
    });
    model.selected = false;
    count += 1;
  });

  renderModelRows();
  renderModelsPicker();

  if (count) {
    toast('أُضيف ' + count + ' موديل — احفظ المزوّد', 'success');
  } else {
    toast('لم تختر أي موديل', 'info');
  }
}

async function saveProvider(event) {
  if (event) event.preventDefault();
  if (state.editor.saving) return;

  const name = getValue('pName').trim();
  const format = getValue('pFormat') || 'openai';
  const baseURL = getValue('pBaseURL').trim();
  const apiKey = getValue('pApiKey').trim();
  const enabled = getChecked('pEnabled');
  const primary = getChecked('pPrimary');
  const editingId = state.editor.providerId;

  const models = state.editor.models
    .map((model) => ({
      id: String(model.id == null ? '' : model.id).trim(),
      name: String(model.name == null ? '' : model.name).trim(),
      maxTokens: Number(model.maxTokens) > 0 ? Math.floor(Number(model.maxTokens)) : MAX_TOKENS_DEFAULT
    }))
    .filter((model) => model.id.length > 0)
    .map((model) => ({ id: model.id, name: model.name || model.id, maxTokens: model.maxTokens }));

  const fail = (message) => {
    setProviderError(message);
    toast(message, 'error');
    return false;
  };

  if (!name) return fail('اكتب اسم المزوّد');
  if (!/^https?:\/\/\S+$/i.test(baseURL)) return fail('عنوان الـ API لازم يبدأ بـ http:// أو https://');
  if (!models.length) return fail('أضف موديلاً واحداً على الأقل (معرّف الموديل مطلوب)');
  if (editingId == null && !apiKey) return fail('مفتاح الـ API مطلوب');
  if (editingId == null && state.providers.length >= state.providerLimit) {
    return fail('الحد الأقصى ' + state.providerLimit + ' مزوّدين في هذه المرحلة');
  }

  const body = { name: name, format: format, baseURL: baseURL, models: models, enabled: enabled, primary: primary };
  if (apiKey) body.apiKey = apiKey;

  state.editor.saving = true;
  setProviderError('');
  const button = document.getElementById('pSubmit');
  setBusy(button, true, 'جارٍ الحفظ…');

  try {
    let saved = null;
    if (editingId == null) {
      const data = await api('/providers', { method: 'POST', body: body });
      saved = data && data.provider ? data.provider : null;
    } else {
      const data = await api('/providers/' + encodeURIComponent(String(editingId)), { method: 'PATCH', body: body });
      saved = data && data.provider ? data.provider : null;
    }
    state.editor.saving = false;
    hideModal('providerModal');
    await refreshProviders();
    if (saved && saved.id != null && state.selection.providerId === ALL_PROVIDERS) {
      state.selection.providerId = saved.id;
    }
    ensureSelectionValid();
    renderAll();
    renderSettings();
    toast(editingId == null ? 'تمت إضافة المزوّد' : 'تم تحديث المزوّد', 'success');
  } catch (error) {
    state.editor.saving = false;
    fail(errText(error));
  } finally {
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------
   Provider actions
   ------------------------------------------------------------------ */

async function testProvider(providerId, button) {
  const provider = findProvider(providerId);
  if (!provider) return;
  setBusy(button, true, 'جارٍ الاختبار…');
  try {
    const data = await api('/providers/' + encodeURIComponent(String(provider.id)) + '/test', { method: 'POST' });
    if (data && data.ok) {
      const latency = Number(data.latencyMs);
      const parts = ['الاتصال ناجح'];
      if (Number.isFinite(latency)) parts.push(latency + 'ms');
      if (data.model) parts.push(String(data.model));
      const message = parts.join(' · ');
      setTestResult(provider.id, 'ok', message);
      toast(message, 'success');
    } else {
      const kind = data && data.kind ? String(data.kind) : 'other';
      const label = KIND_LABELS[kind] || 'خطأ غير معروف';
      const detail = data && data.message ? ' — ' + String(data.message) : '';
      setTestResult(provider.id, 'error', 'فشل الاختبار: ' + label + detail);
      toast('فشل الاختبار: ' + label, 'error');
    }
  } catch (error) {
    toast(errText(error), 'error');
  } finally {
    setBusy(button, false);
  }
}

function setTestResult(providerId, kind, text) {
  const node = document.querySelector('[data-test-for="' + String(providerId).replace(/"/g, '') + '"]');
  if (!node) return;
  node.hidden = false;
  node.textContent = text;
  node.classList.toggle('is-ok', kind === 'ok');
  node.classList.toggle('is-fail', kind === 'error');
}

async function setPrimaryProvider(providerId, button) {
  const provider = findProvider(providerId);
  if (!provider) return;
  setBusy(button, true, '…');
  try {
    await api('/providers/' + encodeURIComponent(String(provider.id)), { method: 'PATCH', body: { primary: true } });
    try {
      await saveSettings({ defaultProviderId: provider.id });
    } catch (error) {
      /* settings are a convenience; the provider flag is the source of truth */
    }
    await refreshProviders();
    ensureSelectionValid();
    renderAll();
    renderSettings();
    toast(tr('صار «{name}» هو الأساسي', { name: String(provider.name || tr('المزوّد')) }), 'success');
  } catch (error) {
    toast(errText(error), 'error');
    setBusy(button, false);
  }
}

async function deleteProvider(providerId, button) {
  const provider = findProvider(providerId);
  if (!provider) return;
  const confirmed = await confirmDialog({
    title: 'حذف المزوّد',
    message: tr('سيتم حذف «{name}» نهائياً مع موديلاته. ما يمكن التراجع عن هذا الإجراء.', { name: String(provider.name || tr('المزوّد')) }),
    confirmLabel: 'حذف',
    danger: true
  });
  if (!confirmed) return;
  if (button) setBusy(button, true, '…');
  try {
    await api('/providers/' + encodeURIComponent(String(provider.id)), { method: 'DELETE' });
    await refreshProviders();
    ensureSelectionValid();
    renderAll();
    renderSettings();
    toast('تم حذف المزوّد', 'success');
  } catch (error) {
    toast(errText(error), 'error');
    if (button) setBusy(button, false);
  }
}

/* ------------------------------------------------------------------
   Admin
   ------------------------------------------------------------------ */

function normalizeAdmin(data) {
  const users = data && Array.isArray(data.users) ? data.users : [];
  return {
    siteClosed: !!(data && data.siteClosed),
    signupOpen: !!(data && data.signupOpen),
    users: users
      .filter((user) => user && user.id != null)
      .map((user) => ({
        id: user.id,
        email: String(user.email || user.user || '—'),
        role: String(user.role || 'user'),
        disabled: !!(user.disabled || user.isDisabled || user.is_disabled),
        providerCount: providerCountOf(user)
      })),
    stats: data && data.stats && typeof data.stats === 'object' ? data.stats : null
  };
}

function providerCountOf(user) {
  if (!user) return null;
  const candidates = [user.providerCount, user.providersCount, user.providers_count];
  for (let index = 0; index < candidates.length; index += 1) {
    const value = candidates[index];
    if (Number.isFinite(Number(value)) && value !== null && value !== '') return Number(value);
  }
  if (Array.isArray(user.providers)) return user.providers.length;
  if (typeof user.providers === 'number' && Number.isFinite(user.providers)) return user.providers;
  return null;
}

function renderAdmin() {
  const admin = state.admin;
  const site = document.getElementById('adminSiteClosed');
  if (site) {
    site.checked = !!(admin && admin.siteClosed);
    site.disabled = state.adminBusy;
  }
  const signup = document.getElementById('adminSignupOpen');
  if (signup) {
    signup.checked = !!(admin && admin.signupOpen);
    signup.disabled = state.adminBusy;
  }

  renderAdminStats();

  const body = document.getElementById('adminUsers');
  const empty = document.getElementById('adminUsersEmpty');
  if (!body) return;

  if (!admin) {
    body.innerHTML = '<tr><td colspan="5" class="table-loading">جارٍ التحميل…</td></tr>';
    if (empty) empty.hidden = true;
    return;
  }

  if (!admin.users.length) {
    body.innerHTML = '';
    if (empty) empty.hidden = false;
    return;
  }
  if (empty) empty.hidden = true;

  body.innerHTML = admin.users.map((user) => {
    const self = state.user && String(state.user.id) === String(user.id);
    const roleLabel = ROLE_LABELS[user.role] || user.role || 'مستخدم';
    const count = user.providerCount == null ? '—' : String(user.providerCount);
    return '<tr>' +
      '<td><div class="user-cell">' +
        '<span class="user-avatar">' + escapeHtml(initial(user.email)) + '</span>' +
        '<div><strong dir="ltr">' + escapeHtml(user.email) + '</strong><small>' + (self ? 'أنت' : '#' + escapeHtml(user.id)) + '</small></div>' +
      '</div></td>' +
      '<td><span class="role-badge">' + escapeHtml(roleLabel) + '</span></td>' +
      '<td>' + escapeHtml(count) + '</td>' +
      '<td>' + (user.disabled ? '<span class="badge badge-off">معطّل</span>' : '<span class="badge badge-on">نشط</span>') + '</td>' +
      '<td><div class="table-actions">' +
        '<button type="button" class="btn btn-ghost btn-xs" data-admin-action="toggle" data-id="' + escapeHtml(user.id) + '"' + (self ? ' disabled' : '') + '>' + (user.disabled ? 'تفعيل' : 'تعطيل') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-xs btn-danger-ghost" data-admin-action="delete" data-id="' + escapeHtml(user.id) + '"' + (self ? ' disabled' : '') + '>حذف</button>' +
      '</div></td>' +
    '</tr>';
  }).join('');
}

function renderAdminStats() {
  const box = document.getElementById('adminStats');
  if (!box) return;
  const stats = state.admin && state.admin.stats ? state.admin.stats : null;
  if (!stats) {
    box.hidden = true;
    return;
  }
  const chips = Object.keys(ADMIN_STAT_LABELS)
    .filter((key) => Number.isFinite(Number(stats[key])))
    .map((key) => '<span class="stat-chip"><strong>' + escapeHtml(stats[key]) + '</strong>' + ADMIN_STAT_LABELS[key] + '</span>');
  if (!chips.length) {
    box.hidden = true;
    return;
  }
  box.innerHTML = chips.join('');
  box.hidden = false;
}

async function loadAdmin() {
  if (!isAdmin()) return;
  const errorBox = document.getElementById('adminError');
  if (errorBox) {
    errorBox.hidden = true;
    errorBox.textContent = '';
  }
  const refresh = document.getElementById('adminRefresh');
  setBusy(refresh, true, 'جارٍ التحديث…');
  try {
    const data = await api('/admin/state');
    state.admin = normalizeAdmin(data);
    renderAdmin();
  } catch (error) {
    if (error.code === 'unauthorized') return;
    if (errorBox) {
      errorBox.textContent = errText(error);
      errorBox.hidden = false;
    } else {
      toast(errText(error), 'error');
    }
  } finally {
    setBusy(refresh, false);
  }
}

async function updateAdminFlags(patch, input) {
  if (state.adminBusy) {
    renderAdmin();
    return;
  }
  state.adminBusy = true;
  if (input) input.disabled = true;
  const body = {
    siteClosed: !!(state.admin && state.admin.siteClosed),
    signupOpen: !!(state.admin && state.admin.signupOpen)
  };
  if (patch && 'siteClosed' in patch) body.siteClosed = !!patch.siteClosed;
  if (patch && 'signupOpen' in patch) body.signupOpen = !!patch.signupOpen;

  try {
    const data = await api('/admin/site', { method: 'POST', body: body });
    if (data && typeof data === 'object' && Array.isArray(data.users)) {
      state.admin = normalizeAdmin(data);
    } else if (state.admin) {
      state.admin.siteClosed = body.siteClosed;
      state.admin.signupOpen = body.signupOpen;
    }
    state.config.siteClosed = body.siteClosed;
    state.config.signupOpen = body.signupOpen;
    toast('تم الحفظ', 'success');
  } catch (error) {
    toast(errText(error), 'error');
  } finally {
    state.adminBusy = false;
    renderAdmin();
  }
}

function findAdminUser(userId) {
  if (!state.admin) return null;
  return state.admin.users.find((user) => String(user.id) === String(userId)) || null;
}

function isSelfUser(user) {
  return !!(state.user && user && String(state.user.id) === String(user.id));
}

async function adminToggleUser(userId, button) {
  const user = findAdminUser(userId);
  if (!user) return;
  if (isSelfUser(user)) {
    toast('ما تقدر تعدّل حسابك من هنا', 'error');
    return;
  }
  setBusy(button, true, '…');
  try {
    await api('/admin/users/' + encodeURIComponent(String(user.id)), {
      method: 'POST',
      body: { disabled: !user.disabled }
    });
    toast(user.disabled ? 'تم تفعيل الحساب' : 'تم تعطيل الحساب', 'success');
    await loadAdmin();
  } catch (error) {
    toast(errText(error), 'error');
    setBusy(button, false);
  }
}

async function adminDeleteUser(userId, button) {
  const user = findAdminUser(userId);
  if (!user) return;
  if (isSelfUser(user)) {
    toast('ما تقدر تحذف حسابك من هنا', 'error');
    return;
  }
  const confirmed = await confirmDialog({
    title: 'حذف المستخدم',
    message: tr('سيتم حذف حساب «{email}» وكل مزوّداته وجلساته نهائياً.', { email: user.email }),
    confirmLabel: 'حذف',
    danger: true
  });
  if (!confirmed) return;
  setBusy(button, true, '…');
  try {
    await api('/admin/users/' + encodeURIComponent(String(user.id)), { method: 'DELETE' });
    toast('تم حذف المستخدم', 'success');
    await loadAdmin();
  } catch (error) {
    toast(errText(error), 'error');
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------
   Tabs
   ------------------------------------------------------------------ */

function setTab(tab) {
  state.tab = tab === 'admin' && isAdmin() ? 'admin' : 'chat';

  const chatView = document.getElementById('chatView');
  const adminView = document.getElementById('adminView');
  if (chatView) chatView.hidden = state.tab !== 'chat';
  if (adminView) adminView.hidden = state.tab !== 'admin';

  $$('.nav-item').forEach((item) => {
    item.classList.toggle('is-active', item.getAttribute('data-nav') === state.tab);
  });

  const controls = document.querySelector('.topbar-controls');
  if (controls) controls.hidden = state.tab === 'admin';

  const title = document.getElementById('topbarTitle');
  if (title) title.textContent = state.tab === 'admin' ? tr('الإدارة') : 'TuRbOoO AI';

  updateTopbarSub();
  closeDrawer();

  if (state.tab === 'admin') loadAdmin();
}

/* ------------------------------------------------------------------
   Event wiring
   ------------------------------------------------------------------ */

function bindEvents() {
  /* auth */
  $$('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchAuthMode(tab.getAttribute('data-auth-mode')));
  });
  const loginForm = document.getElementById('loginForm');
  if (loginForm) loginForm.addEventListener('submit', handleLogin);
  const signupForm = document.getElementById('signupForm');
  if (signupForm) signupForm.addEventListener('submit', handleSignup);

  const passwordForm = document.getElementById('passwordForm');
  if (passwordForm) passwordForm.addEventListener('submit', handlePasswordChange);

  const verifyForm = document.getElementById('verifyForm');
  if (verifyForm) verifyForm.addEventListener('submit', handleVerify);
  const forgotForm = document.getElementById('forgotForm');
  if (forgotForm) forgotForm.addEventListener('submit', handleForgot);
  const resetForm = document.getElementById('resetForm');
  if (resetForm) resetForm.addEventListener('submit', handleReset);
  on('forgotLink', 'click', () => switchAuthMode('forgot'));
  on('verifyResend', 'click', handleResend);
  on('verifyBack', 'click', () => switchAuthMode('login'));
  on('forgotBack', 'click', () => switchAuthMode('login'));
  on('resetBack', 'click', () => switchAuthMode('forgot'));
  on('closedRetry', 'click', () => {
    boot();
  });

  /* navigation */
  on('navChat', 'click', () => setTab('chat'));
  on('navAdmin', 'click', () => setTab('admin'));
  on('sidebarClose', 'click', closeDrawer);
  on('drawerBackdrop', 'click', closeDrawer);
  on('providerAll', 'click', () => selectProvider(ALL_PROVIDERS));
  on('sidebarProviders', 'click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const item = target.closest('[data-provider-id]');
    if (!item) return;
    selectProvider(item.getAttribute('data-provider-id'));
  });
  on('sidebarAddProvider', 'click', openProviderEditorForNew);

  /* sidebar foot + topbar */
  on('openSettings', 'click', openSettings);
  on('settingsBtn', 'click', openSettings);
  on('logoutBtn', 'click', () => logout(document.getElementById('logoutBtn')));
  on('providerSelect', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    changeProvider(target.value);
  });
  on('modelSelect', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement)) return;
    changeModel(target.value);
  });
  on('groupToggle', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    toggleGroupMode(target.checked, target);
  });

  /* chat */
  on('emptyAction', 'click', () => {
    if (state.emptyAction === 'settings') openSettings();
    else openProviderEditorForNew();
  });
  on('chatHero', 'click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const chip = target.closest('[data-prompt]');
    if (!chip) return;
    const input = document.getElementById('composerInput');
    if (!input) return;
    input.value = chip.getAttribute('data-prompt') || '';
    autosize();
    renderComposerState();
    input.focus({ preventScroll: true });
  });
  on('sendBtn', 'click', sendMessage);
  on('composerInput', 'input', () => {
    autosize();
    renderComposerState();
  });
  on('composerInput', 'keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    sendMessage();
  });

  /* settings */
  on('settingsAddProvider', 'click', openProviderEditorForNew);
  on('settingsLogout', 'click', () => logout(document.getElementById('settingsLogout')));
  on('settingsGroupMode', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    toggleGroupMode(target.checked, target);
  });
  on('settingsProviders', 'click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('[data-action]');
    if (!button || button.disabled) return;
    const id = button.getAttribute('data-id');
    const action = button.getAttribute('data-action');
    if (action === 'edit') openProviderEditor(Number(id));
    else if (action === 'delete') deleteProvider(Number(id), button);
    else if (action === 'test') testProvider(Number(id), button);
    else if (action === 'primary') setPrimaryProvider(Number(id), button);
  });

  /* provider editor */
  const providerForm = document.getElementById('providerForm');
  if (providerForm) providerForm.addEventListener('submit', saveProvider);
  on('pAddModel', 'click', () => addModelRow(true));
  on('pFetchModels', 'click', fetchProviderModels);
  on('pPickerAll', 'click', () => setPickerAll(true));
  on('pPickerNone', 'click', () => setPickerAll(false));
  on('pPickerAdd', 'click', addPickedModels);
  on('pPickerSearch', 'input', (event) => {
    state.editor.pickerQuery = event.target.value || '';
    renderModelsPicker();
  });

  const pickerList = document.getElementById('pPickerList');
  if (pickerList) {
    pickerList.addEventListener('change', (event) => {
      const input = event.target;
      if (!input || !input.classList || !input.classList.contains('picker-check')) return;
      const row = input.closest('[data-picker-id]');
      if (!row) return;
      setPickerModelSelected(row.getAttribute('data-picker-id'), input.checked);
    });
  }
  on('pModels', 'input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const field = target.getAttribute('data-model-field');
    if (!field) return;
    const row = target.closest('[data-model-index]');
    if (!row) return;
    const index = Number(row.getAttribute('data-model-index'));
    const model = state.editor.models[index];
    if (!model) return;
    if (field === 'maxTokens') model.maxTokens = target.value;
    else model[field] = target.value;
  });
  on('pModels', 'click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('[data-remove-model]');
    if (!button) return;
    const index = Number(button.getAttribute('data-remove-model'));
    if (!Number.isInteger(index) || index < 0) return;
    state.editor.models.splice(index, 1);
    renderModelRows();
  });

  /* admin */
  on('adminRefresh', 'click', loadAdmin);
  on('adminSiteClosed', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    updateAdminFlags({ siteClosed: target.checked }, target);
  });
  on('adminSignupOpen', 'change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    updateAdminFlags({ signupOpen: target.checked }, target);
  });
  on('adminUsers', 'click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const button = target.closest('[data-admin-action]');
    if (!button || button.disabled) return;
    const id = button.getAttribute('data-id');
    const action = button.getAttribute('data-admin-action');
    if (action === 'toggle') adminToggleUser(id, button);
    else if (action === 'delete') adminDeleteUser(id, button);
  });

  /* modals */
  $$('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => {
      const modal = button.closest('.modal');
      if (modal) hideModal(modal.id);
    });
  });
  on('modalBackdrop', 'click', closeTopModal);

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (modalStack.length) {
      closeTopModal();
      return;
    }
    if (document.body.classList.contains('drawer-open')) closeDrawer();
  });
}


/* ------------------------------------------------------------------
   Quick menu — every setting and action in one place
   ------------------------------------------------------------------ */

let agentQuery = '';

function setQuickMenu(open) {
  const menu = document.getElementById('quickMenu');
  const btn = document.getElementById('menuBtn');
  if (!menu) return;
  menu.hidden = !open;
  if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  if (open) syncThinking();
}

function toggleQuickMenu() {
  const menu = document.getElementById('quickMenu');
  setQuickMenu(Boolean(menu && menu.hidden));
}

/* ------------------------------------------------------------------
   Agent chip, searchable agent picker, thinking level
   ------------------------------------------------------------------ */

function currentProvider() {
  if (String(state.selection.providerId) === ALL_PROVIDERS) return null;
  return findProvider(state.selection.providerId);
}

function currentModel() {
  const provider = currentProvider();
  if (!provider) return null;
  const wanted = state.selection.models[String(provider.id)];
  const models = Array.isArray(provider.models) ? provider.models : [];
  return models.find((model) => String(model.id) === String(wanted)) || models[0] || null;
}

function renderGroupButton() {
  const toggle = document.getElementById('groupToggle');
  if (toggle) toggle.checked = !!state.settings.groupMode;
}

function thinkingLabel(value) {
  const key = value === 'low' ? 'منخفض' : value === 'medium' ? 'متوسط' : value === 'high' ? 'مرتفع' : 'افتراضي';
  return window.TurbooI18n ? window.TurbooI18n.t(key) : key;
}

function renderAgentChip() {
  const text = document.getElementById('agentChipText');
  if (!text) return;
  if (state.settings.groupMode) {
    text.textContent = (window.TurbooI18n ? window.TurbooI18n.t('كل الوكلاء · مجموعة') : 'كل الوكلاء · مجموعة')
      + (state.mode === 'create' ? ' · ' + tr('إنشاء') : '');
    return;
  }
  const provider = currentProvider();
  if (!provider) {
    text.textContent = state.providers.length
      ? (window.TurbooI18n ? window.TurbooI18n.t('اختر وكيلاً') : 'اختر وكيلاً')
      : (window.TurbooI18n ? window.TurbooI18n.t('أضف مزوّداً أولاً') : 'أضف مزوّداً أولاً');
    return;
  }
  const model = currentModel();
  const modeTag = state.mode === 'create' ? ' · ' + tr('إنشاء') : '';
  text.textContent = provider.name + (model ? ' · ' + (model.name || model.id) : '') + ' · ' + thinkingLabel(provider.thinking) + modeTag;
}

function agentEntries() {
  const rows = [];
  state.providers.forEach((provider) => {
    if (!provider || provider.enabled === false) return;
    (Array.isArray(provider.models) ? provider.models : []).forEach((model) => {
      rows.push({ provider: provider, model: model });
    });
  });
  return rows;
}

function renderAgentPicker() {
  const list = document.getElementById('agentList');
  if (!list) return;
  const query = agentQuery.trim().toLowerCase();
  const rows = agentEntries().filter((row) => {
    if (!query) return true;
    return String(row.provider.name || '').toLowerCase().indexOf(query) !== -1
      || String(row.model.id || '').toLowerCase().indexOf(query) !== -1
      || String(row.model.name || '').toLowerCase().indexOf(query) !== -1;
  });

  if (!rows.length) {
    list.innerHTML = '<p class="models-empty">لا يوجد وكيل مطابق — أضف مزوّداً من القائمة أعلى اليمين.</p>';
    return;
  }

  list.innerHTML = rows.map((row) => {
    const active = String(row.provider.id) === String(state.selection.providerId)
      && String(row.model.id) === String(state.selection.models[String(row.provider.id)]);
    return '<button type="button" class="agent-item' + (active ? ' is-active' : '') + '"'
      + ' data-provider-id="' + escapeHtml(row.provider.id) + '"'
      + ' data-model-id="' + escapeHtml(row.model.id) + '">'
      + '<span class="agent-item-name">' + escapeHtml(row.provider.name || '') + '</span>'
      + '<span class="agent-item-model" dir="ltr">' + escapeHtml(row.model.id) + '</span>'
      + '<span class="agent-item-think">' + escapeHtml(thinkingLabel(row.provider.thinking)) + '</span>'
      + '</button>';
  }).join('');
}

function openAgentPicker() {
  agentQuery = '';
  const search = document.getElementById('agentSearch');
  if (search) search.value = '';
  renderAgentPicker();
  showModal('agentPickerModal');
  if (search) setTimeout(() => search.focus({ preventScroll: true }), 60);
}

function pickAgent(providerId, modelId) {
  state.selection.providerId = String(providerId);
  state.selection.models[String(providerId)] = String(modelId);
  const providerSelect = document.getElementById('providerSelect');
  if (providerSelect) providerSelect.value = String(providerId);
  renderModelSelect();
  const modelSelect = document.getElementById('modelSelect');
  if (modelSelect) modelSelect.value = String(modelId);
  renderAgentChip();
  syncThinking();
  saveSelection();
  hideModal('agentPickerModal');
}

function syncThinking() {
  const select = document.getElementById('thinkingSelect');
  const provider = currentProvider();
  if (!select) return;
  select.disabled = !provider;
  select.value = provider ? (provider.thinking || '') : '';
}

async function changeThinking(value) {
  const provider = currentProvider();
  if (!provider) {
    toast('اختر وكيلاً أولاً', 'info');
    return;
  }
  try {
    const data = await api('/providers/' + encodeURIComponent(String(provider.id)), {
      method: 'PATCH',
      body: { thinking: value }
    });
    const updated = data && data.provider ? data.provider : null;
    const index = state.providers.findIndex((item) => String(item.id) === String(provider.id));
    if (index !== -1 && updated) {
      state.providers[index] = Object.assign({}, state.providers[index], { thinking: updated.thinking });
    }
    renderAgentChip();
    renderAgentPicker();
    toast('مستوى التفكير: ' + thinkingLabel(value), 'success');
  } catch (error) {
    toast(errText(error), 'error');
    syncThinking();
  }
}

/* ------------------------------------------------------------------
   Menu and picker bindings
   ------------------------------------------------------------------ */


function applyLanguage(code) {
  if (!window.TurbooI18n) return;
  // switch first, then rebuild the labels the app writes from templates
  window.TurbooI18n.set(code);
  renderAgentChip();
  syncThinking();
  renderGroupButton();
  updateTopbarSub();
  renderUsage(state.usage);

  const select = document.getElementById('langSelect');
  if (select) select.value = window.TurbooI18n.lang;
  const button = document.getElementById('langBtn');
  if (button) button.textContent = String(window.TurbooI18n.lang || 'ar').toUpperCase();
  document.querySelectorAll('[data-lang]').forEach((node) => {
    node.classList.toggle('is-active', node.getAttribute('data-lang') === window.TurbooI18n.lang);
  });
}

function bindMenuEvents() {
  on('menuBtn', 'click', (event) => { event.stopPropagation(); toggleQuickMenu(); });
  on('qmClose', 'click', () => setQuickMenu(false));

  // Show which build this page is running (catches a stale cached copy).
  api('/config').then((config) => {
    const stamp = document.getElementById('qmBuild');
    if (stamp && config && config.build) stamp.textContent = config.build;
  }).catch(() => {});
  on('qmAddProvider', 'click', () => { setQuickMenu(false); openProviderEditorForNew(); });
  on('qmProviders', 'click', () => { setQuickMenu(false); openDrawer(); });
  on('qmSettings', 'click', () => { setQuickMenu(false); openSettings(); });
  on('qmAdmin', 'click', () => { setQuickMenu(false); setTab('admin'); });
  on('qmLogout', 'click', () => { setQuickMenu(false); logout(document.getElementById('qmLogout')); });

  on('agentChip', 'click', openAgentPicker);
  on('attachVoice', 'click', (event) => toggleVoice(event.currentTarget));
  on('fileInput', 'change', onFilesPicked);
  on('plusBtn', 'click', (event) => {
    event.stopPropagation();
    const menu = document.getElementById('attachMenu');
    const button = document.getElementById('plusBtn');
    if (!menu) return;
    menu.hidden = !menu.hidden;
    if (button) button.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
  });
  on('menuFile', 'click', () => { closeAttachMenu(); pickFiles(); });
  on('menuLocation', 'click', () => { closeAttachMenu(); shareLocation(); });
  document.addEventListener('click', (event) => {
    const menu = document.getElementById('attachMenu');
    if (!menu || menu.hidden) return;
    if (menu.contains(event.target)) return;
    closeAttachMenu();
  });
  const pendingBox = document.getElementById('pendingFiles');
  if (pendingBox) {
    pendingBox.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-remove-pending]');
      if (btn) removePending(Number(btn.getAttribute('data-remove-pending')));
    });
  }
  on('agentSearch', 'input', (event) => {
    agentQuery = event.target.value || '';
    renderAgentPicker();
  });

  const agentList = document.getElementById('agentList');
  if (agentList) {
    agentList.addEventListener('click', (event) => {
      const item = event.target.closest('[data-provider-id]');
      if (!item) return;
      pickAgent(item.getAttribute('data-provider-id'), item.getAttribute('data-model-id'));
    });
  }

  on('thinkingSelect', 'change', (event) => changeThinking(event.target.value));

  // language: apply immediately, re-render the labels the app builds in JS
  const langSelect = document.getElementById('langSelect');
  if (langSelect && window.TurbooI18n) langSelect.value = window.TurbooI18n.read();
  // language: topbar button + menu + auth screen row
  on('langBtn', 'click', (event) => {
    event.stopPropagation();
    const menu = document.getElementById('langMenu');
    const button = document.getElementById('langBtn');
    if (!menu) return;
    menu.hidden = !menu.hidden;
    if (button) button.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
  });
  document.querySelectorAll('[data-lang]').forEach((node) => {
    node.addEventListener('click', (event) => {
      event.stopPropagation();
      applyLanguage(node.getAttribute('data-lang'));
      const menu = document.getElementById('langMenu');
      if (menu) menu.hidden = true;
    });
  });
  document.addEventListener('click', (event) => {
    const menu = document.getElementById('langMenu');
    if (!menu || menu.hidden) return;
    if (menu.contains(event.target) || (event.target.closest && event.target.closest('#langBtn'))) return;
    menu.hidden = true;
  });

  on('langSelect', 'change', (event) => {
    renderUsage(state.usage);
    applyLanguage(event.target.value);
  });
  on('providerSelect', 'change', () => { renderAgentChip(); syncThinking(); });
  on('modelSelect', 'change', () => renderAgentChip());
  on('groupToggle', 'change', () => renderAgentChip());

  document.addEventListener('click', (event) => {
    const menu = document.getElementById('quickMenu');
    const btn = document.getElementById('menuBtn');
    if (!menu || menu.hidden) return;
    if (menu.contains(event.target) || (btn && btn.contains(event.target))) return;
    setQuickMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setQuickMenu(false);
  });
}

/* ------------------------------------------------------------------
   Start
   ------------------------------------------------------------------ */

bindEvents();
bindMenuEvents();
bindModeEvents();
bindPasswordToggles();
applyLanguage((window.TurbooI18n && window.TurbooI18n.lang) || 'ar');
boot();

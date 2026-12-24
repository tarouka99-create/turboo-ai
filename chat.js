/**
 * Chat engine: any OpenAI-compatible / Anthropic / Gemini endpoint, with
 * automatic failover, group mode and name routing.
 *
 * The engine is provider-agnostic — nothing is hard-coded to OpenAI, Anthropic
 * or Google. A provider is only a base URL, a key, a wire format and a model
 * list, so any endpoint that speaks one of the three formats works.
 */
import { AppError } from './auth.js';
import { enabledProviderRows, findProvider, withKey } from './providers.js';
import { describeFiles } from './files.js';

const DEFAULT_MAX_TOKENS = 8192;
const REQUEST_TIMEOUT_MS = 180_000;

/** Turn an HTTP status and message into a failover-relevant kind. */
export function classifyError(status, message) {
  const m = (message || '').toLowerCase();
  if (status === 429) return 'quota';
  if (/quota|insufficient|balance|billing|credit|limit|daily|quota exceeded/i.test(m)) return 'quota';
  if (/rate ?limit|too many|throttl|busy/i.test(m)) return 'rate';
  if (status === 401 || status === 403 || /invalid.*key|unauthorized|forbidden|auth/i.test(m)) return 'auth';
  if (status >= 500) return 'server';
  if (/econn|socket|timed ?out|fetch failed|network|abort/i.test(m)) return 'network';
  if (/not ?found|model is not found|no such model|does not exist/i.test(m)) return 'model';
  return 'other';
}

// ---------- request builders ----------

function maxTokensFor(provider, model) {
  const m = (provider.models || []).find((x) => x.id === model);
  return Number(m?.maxTokens) || DEFAULT_MAX_TOKENS;
}

/** OpenAI-style content: text plus image parts for vision models. */
function openaiContent(msg) {
  const files = Array.isArray(msg.files) ? msg.files : [];
  const images = files.filter((f) => String(f.type).startsWith('image/'));
  const text = String(msg.content || '') + describeFiles(files.filter((f) => !String(f.type).startsWith('image/')));
  if (!images.length) return text;
  return [
    { type: 'text', text: text || ' ' },
    ...images.map((f) => ({ type: 'image_url', image_url: { url: 'data:' + f.type + ';base64,' + f.buffer.toString('base64') } })),
  ];
}

function anthropicContent(msg) {
  const files = Array.isArray(msg.files) ? msg.files : [];
  const images = files.filter((f) => String(f.type).startsWith('image/'));
  const text = String(msg.content || '') + describeFiles(files.filter((f) => !String(f.type).startsWith('image/')));
  if (!images.length) return text;
  return [
    ...images.map((f) => ({ type: 'image', source: { type: 'base64', media_type: f.type, data: f.buffer.toString('base64') } })),
    { type: 'text', text: text || ' ' },
  ];
}

function geminiParts(msg) {
  const files = Array.isArray(msg.files) ? msg.files : [];
  const images = files.filter((f) => String(f.type).startsWith('image/'));
  const text = String(msg.content || '') + describeFiles(files.filter((f) => !String(f.type).startsWith('image/')));
  const parts = [];
  if (text) parts.push({ text });
  images.forEach((f) => parts.push({ inlineData: { mimeType: f.type, data: f.buffer.toString('base64') } }));
  return parts.length ? parts : [{ text: ' ' }];
}

function buildOpenai(provider, key, model, messages) {
  return {
    url: provider.baseURL.replace(/\/+$/, '') + '/chat/completions',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: { model, messages: messages.map((m) => ({ role: m.role, content: openaiContent(m) })), max_tokens: maxTokensFor(provider, model) },
    parse: (d) => {
      const c = (d.choices || [])[0] || {};
      const content = (c.message || {}).content;
      const text = Array.isArray(content) ? content.map((p) => p?.text || '').join('') : (content || '');
      return { content: text, finish: c.finish_reason || 'stop' };
    },
  };
}

function buildAnthropic(provider, key, model, messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  const msgs = messages.filter((m) => m.role !== 'system');
  const body = { model, messages: msgs.map((m) => ({ role: m.role, content: anthropicContent(m) })), max_tokens: maxTokensFor(provider, model) };
  if (system) body.system = system;
  return {
    url: provider.baseURL.replace(/\/+$/, '') + '/messages',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body,
    parse: (d) => {
      const parts = (d.content || []).filter((b) => b.type === 'text').map((b) => b.text);
      return { content: parts.join(''), finish: d.stop_reason || 'end_turn' };
    },
  };
}

function buildGemini(provider, key, model, messages) {
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: geminiParts(m) }));
  const body = { contents, generationConfig: { maxOutputTokens: maxTokensFor(provider, model) } };
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return {
    url: provider.baseURL.replace(/\/+$/, '') + '/models/' + encodeURIComponent(model) + ':generateContent',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key, Authorization: 'Bearer ' + key },
    body,
    parse: (d) => {
      const cand = (d.candidates || [])[0] || {};
      const parts = (cand.content || {}).parts || [];
      return { content: parts.map((x) => x.text || '').join(''), finish: 'stop' };
    },
  };
}

/** Reasoning budgets used when a provider's thinking level is set. */
const THINKING_BUDGET = { low: 1024, medium: 4096, high: 16384 };

/**
 * Translate the provider's thinking level into its native parameter.
 * Nothing is sent when the level is empty, so non-reasoning models keep working.
 */
function applyThinking(format, body, thinking) {
  if (!thinking) return body;
  const budget = THINKING_BUDGET[thinking];
  if (!budget) return body;

  if (format === 'anthropic') {
    body.thinking = { type: 'enabled', budget_tokens: budget };
    // Anthropic requires max_tokens to exceed the thinking budget.
    if (!body.max_tokens || body.max_tokens <= budget) body.max_tokens = budget + 2048;
  } else if (format === 'gemini') {
    body.generationConfig = { ...(body.generationConfig || {}), thinkingConfig: { thinkingBudget: budget } };
  } else {
    body.reasoning_effort = thinking;
  }
  return body;
}

function buildRequest(provider, key, model, messages) {
  const req = provider.format === 'anthropic'
    ? buildAnthropic(provider, key, model, messages)
    : provider.format === 'gemini'
      ? buildGemini(provider, key, model, messages)
      : buildOpenai(provider, key, model, messages);
  applyThinking(provider.format, req.body, provider.thinking);
  return req;
}

/** Perform one provider call. Throws an error carrying `kind` and `status`. */
export async function callProvider(provider, model, messages) {
  if (!provider.apiKey) throw Object.assign(new Error('لا يوجد مفتاح API لهذا المزوّد'), { kind: 'auth' });

  let req;
  try {
    req = buildRequest(provider, provider.apiKey, model, messages);
  } catch (e) {
    throw Object.assign(e, { kind: 'other' });
  }

  let res;
  try {
    res = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (e) {
    const kind = e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'network' : classifyError(0, e?.message);
    throw Object.assign(new Error('تعذّر الاتصال بالمزوّد: ' + (e?.message || 'network')), { kind });
  }

  const raw = await res.text();
  let data = null;
  try { data = JSON.parse(raw); } catch { /* keep null */ }

  if (!res.ok) {
    const msg = (data && (data.error?.message || data.message || (typeof data.error === 'string' ? data.error : ''))) || ('HTTP ' + res.status);
    throw Object.assign(new Error(String(msg) + ' (HTTP ' + res.status + ')'), {
      kind: classifyError(res.status, msg),
      status: res.status,
    });
  }

  if (data === null) throw Object.assign(new Error('استجابة غير صالحة من المزوّد'), { kind: 'other' });

  let out;
  try { out = req.parse(data); } catch (e) { throw Object.assign(new Error('استجابة غير متوقعة: ' + e.message), { kind: 'other' }); }
  return { ...out, usage: data.usage || data.usageMetadata || null };
}

// ---------- name routing ----------

const NICKNAMES = new Set([
  'claude', 'anthropic', 'gpt', 'openai', 'chatgpt', 'grok', 'xai', 'gemini', 'google',
  'deepseek', 'glm', 'zhipu', 'qwen', 'llama', 'mistral', 'sensenova', 'sense', 'kimi',
  'moonshot', 'ernie', 'yi', 'minimax', 'doubao', 'spark', 'perplexity',
]);

function pickModel(provider, preferred) {
  const models = provider.models || [];
  if (!models.length) return null;
  if (preferred && models.some((m) => m.id === preferred)) return preferred;
  return models[0].id;
}

/** Resolve a spoken token to `{ providerName, model }`. */
export function resolveMention(term, providers) {
  const q = String(term || '').toLowerCase().trim();
  if (!q || q.length < 2) return null;

  // exact provider name
  const byName = providers.find((p) => p.name.toLowerCase() === q);
  if (byName) return { providerName: byName.name, model: null, token: term };

  // exact model id or display name
  for (const p of providers) {
    for (const m of p.models || []) {
      if (m.id.toLowerCase() === q || (m.name || '').toLowerCase() === q) {
        return { providerName: p.name, model: m.id, token: term };
      }
    }
  }

  // nickname or partial model match (claude -> claude-haiku-5.5, gpt -> gpt-6.2-astra)
  if (NICKNAMES.has(q) || q.length >= 3) {
    for (const p of providers) {
      for (const m of p.models || []) {
        const hay = (m.id + ' ' + (m.name || '')).toLowerCase();
        if (hay.includes(q)) return { providerName: p.name, model: m.id, token: term };
      }
    }
    const byPartial = providers.find((p) => p.name.toLowerCase().includes(q));
    if (byPartial) return { providerName: byPartial.name, model: null, token: term };
  }
  return null;
}

export function detectMention(text, providers) {
  if (!text) return null;
  const t = String(text);

  // Explicit @mentions win.
  for (const m of t.matchAll(/@([\p{L}\p{N}_.\-]+)/gu)) {
    const hit = resolveMention(m[1], providers);
    if (hit) return { ...hit, fromAt: true };
  }

  // A nickname or a provider name anywhere in the message.
  const words = t.split(/[^\p{L}\p{N}_.\-]+/u).filter((w) => w.length >= 2);
  for (const w of words) {
    const low = w.toLowerCase();
    if (NICKNAMES.has(low) || providers.some((p) => p.name.toLowerCase() === low)) {
      const hit = resolveMention(w, providers);
      if (hit) return { ...hit, fromAt: false };
    }
  }

  // A model id written as a word.
  for (const w of words) {
    const hit = resolveMention(w, providers);
    if (hit && hit.model) return { ...hit, fromAt: false };
  }
  return null;
}

/** Remove the addressing token from the prompt before sending it. */
export function stripMention(text, mention) {
  let out = String(text);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (mention?.token) {
    out = out.replace(new RegExp('@' + esc(mention.token), 'giu'), ' ');
    out = out.replace(new RegExp('(^|\\s)' + esc(mention.token) + '(?=\\s|$|[,:،])', 'giu'), ' ');
  }
  out = out.replace(/@[\p{L}\p{N}_.\-]+/gu, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

// ---------- ordering ----------

function candidateOrder(providers, providerId, groupMode, mention) {
  const usable = providers.filter((p) => p.enabled && (p.models || []).length > 0);

  if (mention) {
    const first = usable.filter((p) => p.name === mention.providerName);
    if (!groupMode) return first;
    const rest = usable.filter((p) => p.name !== mention.providerName);
    return [...first, ...rest];
  }

  if (!groupMode) {
    if (providerId) {
      const one = usable.filter((p) => String(p.id) === String(providerId));
      if (one.length) return one;
    }
    const primary = usable.filter((p) => p.primary);
    return primary.length ? primary : usable.slice(0, 1);
  }

  const primary = usable.filter((p) => p.primary);
  const rest = usable.filter((p) => !p.primary);
  return [...primary, ...rest];
}

// ---------- the chat call ----------

export async function chat({ userId, providerId, model, messages, groupMode }) {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new AppError('bad_request', 400, 'لا توجد رسائل');
  }
  const clean = messages
    .filter((m) => m && typeof m.content === 'string' && ['user', 'assistant', 'system'].includes(m.role))
    .slice(-40)
    .map((m) => {
      const out = { role: m.role, content: m.content.slice(0, 20000) };
      // attachments travel with the message so the provider can see them
      if (Array.isArray(m.files) && m.files.length) out.files = m.files.slice(0, 6);
      return out;
    });
  if (!clean.length) throw new AppError('bad_request', 400, 'لا توجد رسائل صالحة');

  const rows = enabledProviderRows(userId);
  const providers = rows.map(withKey);
  if (!providers.length) throw new AppError('no_providers', 400, 'أضف مزوّداً أولاً من الإعدادات');

  // Name routing on the latest user message.
  const lastUser = [...clean].reverse().find((m) => m.role === 'user');
  const mention = lastUser ? detectMention(lastUser.content, providers) : null;
  let outgoing = clean;
  if (mention && lastUser) {
    const stripped = stripMention(lastUser.content, mention);
    outgoing = clean.map((m, i) => (i === clean.length - 1 ? { ...m, content: stripped || m.content } : m));
  }

  const effProviderId = mention
    ? (providers.find((p) => p.name === mention.providerName)?.id ?? providerId)
    : providerId;
  const effModel = mention?.model || model || null;

  const candidates = candidateOrder(providers, effProviderId, Boolean(groupMode), mention);
  if (!candidates.length) throw new AppError('no_providers', 400, 'لا يوجد مزوّد متاح — تحقق من التفعيل والنماذج');

  const errors = [];
  for (const p of candidates) {
    const mdl = pickModel(p, effModel);
    if (!mdl) {
      errors.push({ provider: p.name, error: 'لا يوجد نموذج لهذا المزوّد', kind: 'model' });
      continue;
    }
    try {
      let result;
      try {
        result = await callProvider(p, mdl, outgoing);
      } catch (first) {
        // A provider-side blip (529 maintenance, 5xx, dropped connection) is
        // usually gone a moment later: retry once before failing over.
        const transient = first.kind === 'server' || first.kind === 'network';
        if (!transient) throw first;
        await new Promise((resolve) => setTimeout(resolve, 900));
        result = await callProvider(p, mdl, outgoing);
      }
      if (!result.content || !result.content.trim()) {
        errors.push({ provider: p.name, model: mdl, error: 'رد فارغ', kind: 'empty' });
        continue;
      }
      return {
        provider: p.name,
        providerId: p.id,
        providerName: p.name,
        model: mdl,
        content: result.content,
        finish: result.finish || 'stop',
        usage: result.usage || null,
        attempted: errors.length + 1,
        failover: errors.length > 0,
        group: Boolean(groupMode),
        mentioned: Boolean(mention),
        mentionToken: mention ? mention.token : null,
        errors,
      };
    } catch (e) {
      errors.push({ provider: p.name, model: mdl, error: e.message, kind: e.kind || 'other', status: e.status ?? null });
    }
  }

  const err = new AppError('all_failed', 502, 'فشلت كل المزوّدات: ' + errors.map((e) => e.provider + ' — ' + e.error).join(' | '));
  err.errors = errors;
  throw err;
}

// ---------- provider diagnostics ----------

/** Verify a provider answers. Returns `{ ok, latencyMs, model }` or throws. */
export async function testProvider(providerRow) {
  const provider = withKey(providerRow);
  const model = pickModel(provider);
  if (!model) throw new AppError('no_models', 400, 'أضف نموذجاً واحداً على الأقل لهذا المزوّد');

  const started = Date.now();
  const result = await callProvider(provider, model, [{ role: 'user', content: 'ping' }]);
  return {
    ok: true,
    latencyMs: Date.now() - started,
    model,
    sample: String(result.content || '').slice(0, 120),
  };
}

/** Fetch the provider's model catalogue, if it exposes one. */
/**
 * Fetch a provider's model catalogue from plain credentials.
 * Used both by the editor (before the provider is saved) and for stored rows.
 */
export async function listModelsFromCreds(p) {
  const base = p.baseURL.replace(/\/+$/, '');
  const urls = p.format === 'anthropic'
    ? [{ url: base + '/models', headers: { 'x-api-key': p.apiKey, 'anthropic-version': '2023-06-01' } }]
    : p.format === 'gemini'
      ? [{ url: base + '/models', headers: { 'x-goog-api-key': p.apiKey } }]
      : [{ url: base + '/models', headers: { Authorization: 'Bearer ' + p.apiKey } }];

  let lastError = 'no models endpoint';
  for (const u of urls) {
    try {
      const res = await fetch(u.url, { headers: u.headers, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) { lastError = 'HTTP ' + res.status; continue; }
      const data = await res.json();
      const arr = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
      const models = arr
        .map((m) => {
          const raw = String(m.id || m.name || '');
          const id = raw.replace(/^models\//, '');
          if (!id) return null;
          return { id, name: String(m.display_name || m.displayName || id) };
        })
        .filter(Boolean);
      if (models.length) return { models };
    } catch (e) {
      lastError = e?.message || String(e);
    }
  }
  throw new AppError('models_unavailable', 502, 'تعذّر جلب قائمة النماذج: ' + lastError);
}

/** Fetch the model catalogue for a stored provider row. */
export async function listRemoteModels(providerRow) {
  return listModelsFromCreds(withKey(providerRow));
}

export { DEFAULT_MAX_TOKENS };

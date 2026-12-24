/**
 * Per-user provider CRUD.
 *
 * Every user brings their own providers; nothing is pre-created and nothing is
 * shared between accounts. API keys are encrypted at rest and never returned.
 * The six-provider limit is enforced here (the UI mirrors it).
 */
import { db } from './db.js';
import { AppError, MAX_PROVIDERS } from './auth.js';
import { encryptSecret, decryptSecret, maskSecret } from './crypto.js';

export const FORMATS = ['openai', 'anthropic', 'gemini'];

/** Reasoning effort levels; '' means "let the provider decide". */
export const THINKING = ['', 'low', 'medium', 'high'];

function validateThinking(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (!THINKING.includes(v)) throw new AppError('invalid_provider', 400, 'مستوى تفكير غير صالح');
  return v;
}

function rowToPublic(row) {
  if (!row) return null;
  let models = [];
  try { models = JSON.parse(row.models); } catch { models = []; }
  return {
    id: row.id,
    name: row.name,
    format: row.format,
    baseURL: row.base_url,
    apiKeyMasked: maskSecret(decryptSecret(row.api_key)),
    models,
    enabled: Boolean(row.enabled),
    primary: Boolean(row.is_primary),
    thinking: row.thinking || '',
    sort: row.sort,
  };
}

/** The provider row plus its decrypted key — server-internal use only. */
export function withKey(row) {
  if (!row) return null;
  let models = [];
  try { models = JSON.parse(row.models); } catch { models = []; }
  return {
    id: row.id,
    name: row.name,
    format: row.format,
    baseURL: row.base_url,
    apiKey: decryptSecret(row.api_key),
    models,
    enabled: Boolean(row.enabled),
    primary: Boolean(row.is_primary),
    thinking: row.thinking || '',
  };
}

export function listProviders(userId) {
  return db.prepare('SELECT * FROM providers WHERE user_id = ? ORDER BY is_primary DESC, sort ASC, id ASC')
    .all(userId)
    .map(rowToPublic);
}

export function providerRows(userId) {
  return db.prepare('SELECT * FROM providers WHERE user_id = ? ORDER BY is_primary DESC, sort ASC, id ASC').all(userId);
}

export function enabledProviderRows(userId) {
  return db.prepare('SELECT * FROM providers WHERE user_id = ? AND enabled = 1 ORDER BY is_primary DESC, sort ASC, id ASC').all(userId);
}

export function findProvider(userId, id) {
  return db.prepare('SELECT * FROM providers WHERE user_id = ? AND id = ?').get(userId, Number(id));
}

export function validateBaseURL(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { throw new AppError('invalid_provider', 400, 'عنوان الخدمة (Base URL) غير صالح'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new AppError('invalid_provider', 400, 'العنوان يجب أن يبدأ بـ http أو https');
  return u.toString().replace(/\/+$/, '');
}

function validateModels(models) {
  if (!Array.isArray(models) || models.length === 0) {
    throw new AppError('invalid_provider', 400, 'أضف نموذجاً واحداً على الأقل');
  }
  if (models.length > 50) throw new AppError('invalid_provider', 400, 'عدد النماذج كبير جداً');
  return models.map((m) => {
    const id = String(m?.id || '').trim();
    if (!id || id.length > 120) throw new AppError('invalid_provider', 400, 'معرّف النموذج مطلوب');
    const name = String(m?.name || id).trim().slice(0, 120);
    const maxTokens = Number(m?.maxTokens) > 0 ? Math.min(Math.floor(Number(m.maxTokens)), 200000) : 8192;
    return { id, name, maxTokens };
  });
}

export function addProvider(userId, body) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM providers WHERE user_id = ?').get(userId).n;
  if (count >= MAX_PROVIDERS) {
    throw new AppError('limit_reached', 409, 'الحد الأقصى 6 مزوّدين في هذه المرحلة');
  }

  const name = String(body?.name || '').trim().slice(0, 60);
  if (!name) throw new AppError('invalid_provider', 400, 'اسم المزوّد مطلوب');

  const format = String(body?.format || '').trim();
  if (!FORMATS.includes(format)) throw new AppError('invalid_provider', 400, 'صيغة غير مدعومة');

  const baseURL = validateBaseURL(body?.baseURL);
  const apiKey = String(body?.apiKey || '').trim();
  if (!apiKey) throw new AppError('invalid_provider', 400, 'مفتاح الـ API مطلوب');
  if (apiKey.length > 500) throw new AppError('invalid_provider', 400, 'مفتاح الـ API طويل جداً');

  const models = validateModels(body?.models);

  if (db.prepare('SELECT id FROM providers WHERE user_id = ? AND lower(name) = lower(?)').get(userId, name)) {
    throw new AppError('duplicate_name', 409, 'يوجد مزوّد بهذا الاسم');
  }

  const isPrimary = Boolean(body?.primary) || count === 0;
  if (isPrimary) db.prepare('UPDATE providers SET is_primary = 0 WHERE user_id = ?').run(userId);

  const enabled = body?.enabled === false ? 0 : 1;
  const thinking = validateThinking(body?.thinking);
  const info = db.prepare(`
    INSERT INTO providers (user_id, name, format, base_url, api_key, models, enabled, is_primary, sort, thinking, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(userId, name, format, baseURL, encryptSecret(apiKey), JSON.stringify(models), enabled, isPrimary ? 1 : 0, count, thinking, Date.now());

  return rowToPublic(findProvider(userId, Number(info.lastInsertRowid)));
}

export function updateProvider(userId, id, body) {
  const row = findProvider(userId, id);
  if (!row) throw new AppError('not_found', 404, 'المزوّد غير موجود');

  const sets = [];
  const args = [];

  if (body?.name !== undefined) {
    const name = String(body.name).trim().slice(0, 60);
    if (!name) throw new AppError('invalid_provider', 400, 'اسم المزوّد مطلوب');
    const clash = db.prepare('SELECT id FROM providers WHERE user_id = ? AND lower(name) = lower(?) AND id <> ?').get(userId, name, row.id);
    if (clash) throw new AppError('duplicate_name', 409, 'يوجد مزوّد بهذا الاسم');
    sets.push('name = ?'); args.push(name);
  }
  if (body?.format !== undefined) {
    const format = String(body.format).trim();
    if (!FORMATS.includes(format)) throw new AppError('invalid_provider', 400, 'صيغة غير مدعومة');
    sets.push('format = ?'); args.push(format);
  }
  if (body?.baseURL !== undefined) {
    sets.push('base_url = ?'); args.push(validateBaseURL(body.baseURL));
  }
  if (body?.apiKey !== undefined && String(body.apiKey).trim() !== '') {
    const apiKey = String(body.apiKey).trim();
    if (apiKey.length > 500) throw new AppError('invalid_provider', 400, 'مفتاح الـ API طويل جداً');
    sets.push('api_key = ?'); args.push(encryptSecret(apiKey));
  }
  if (body?.models !== undefined) {
    sets.push('models = ?'); args.push(JSON.stringify(validateModels(body.models)));
  }
  if (body?.enabled !== undefined) {
    sets.push('enabled = ?'); args.push(body.enabled ? 1 : 0);
  }
  if (body?.thinking !== undefined) {
    sets.push('thinking = ?'); args.push(validateThinking(body.thinking));
  }
  if (body?.primary !== undefined && body.primary) {
    db.prepare('UPDATE providers SET is_primary = 0 WHERE user_id = ?').run(userId);
    sets.push('is_primary = 1');
  }

  if (sets.length > 0) {
    db.prepare(`UPDATE providers SET ${sets.join(', ')} WHERE user_id = ? AND id = ?`).run(...args, userId, row.id);
  }
  return rowToPublic(findProvider(userId, row.id));
}

export function deleteProvider(userId, id) {
  const row = findProvider(userId, id);
  if (!row) throw new AppError('not_found', 404, 'المزوّد غير موجود');
  db.prepare('DELETE FROM providers WHERE user_id = ? AND id = ?').run(userId, row.id);
  // Keep a primary provider whenever one is left.
  const rest = db.prepare('SELECT id FROM providers WHERE user_id = ? ORDER BY sort ASC, id ASC LIMIT 1').get(userId);
  if (rest && !db.prepare('SELECT id FROM providers WHERE user_id = ? AND is_primary = 1').get(userId)) {
    db.prepare('UPDATE providers SET is_primary = 1 WHERE id = ?').run(rest.id);
  }
  db.prepare('UPDATE settings SET default_provider_id = NULL WHERE user_id = ? AND default_provider_id = ?').run(userId, row.id);
  return { ok: true };
}

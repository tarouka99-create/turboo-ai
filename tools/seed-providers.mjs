/**
 * Import the providers from the old single-user `ai-hub` project into an
 * account of the new multi-user app.
 *
 * The keys are read from `ai-hub/keys.json`, encrypted with the app's master key
 * and stored per user — the same path the UI uses, so all validation and the
 * six-provider limit apply.
 *
 *   node tools/seed-providers.mjs <email>
 */
import fs from 'node:fs';
import path from 'node:path';

import { db } from '../db.js';
import { addProvider, listProviders, FORMATS } from '../providers.js';

const email = String(process.argv[2] || '').trim().toLowerCase();
if (!email) {
  console.error('usage: node tools/seed-providers.mjs <email>');
  process.exit(1);
}

const user = db.prepare('SELECT id, email FROM users WHERE email = ?').get(email);
if (!user) {
  console.error(`no account for ${email}`);
  process.exit(1);
}

const HUB = path.join(import.meta.dirname, '..', '..', 'ai-hub');
const providersFile = path.join(HUB, 'providers.json');
const keysFile = path.join(HUB, 'keys.json');

if (!fs.existsSync(providersFile)) {
  console.error('missing ' + providersFile);
  process.exit(1);
}

const old = JSON.parse(fs.readFileSync(providersFile, 'utf8'));
const keys = fs.existsSync(keysFile) ? JSON.parse(fs.readFileSync(keysFile, 'utf8')) : {};

// old `api` values are the same three wire formats the new app understands
const mapFormat = (api) => (FORMATS.includes(api) ? api : 'openai');

const existing = new Set(listProviders(user.id).map((p) => p.name.toLowerCase()));
let added = 0;
let skipped = 0;

for (const p of old) {
  const name = String(p.id || p.name || '').trim();
  if (!name) continue;

  if (existing.has(name.toLowerCase())) {
    console.log(`skip   ${name} (already present)`);
    skipped++;
    continue;
  }

  const apiKey = keys[p.id];
  if (!apiKey) {
    console.log(`skip   ${name} (no API key in keys.json)`);
    skipped++;
    continue;
  }

  const models = (p.models || []).map((m) => ({
    id: String(m.id || m),
    name: String(m.name || m.id || m),
    maxTokens: Number(m.maxTokens) || 8192,
  }));
  if (!models.length) {
    console.log(`skip   ${name} (no models)`);
    skipped++;
    continue;
  }

  try {
    const created = addProvider(user.id, {
      name,
      format: mapFormat(p.api),
      baseURL: p.baseURL,
      apiKey,
      models,
      enabled: true,
      primary: Boolean(p.primary),
    });
    console.log(`added  ${created.name} (${created.format}) — ${created.models.length} models — key ${created.apiKeyMasked}`);
    added++;
  } catch (e) {
    console.log(`failed ${name}: ${e.code || ''} ${e.message}`);
    skipped++;
  }
}

console.log(`\n${user.email}: ${added} added, ${skipped} skipped, ${listProviders(user.id).length} total`);

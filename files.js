/**
 * Attachment storage: bytes on disk, metadata in SQLite.
 *
 * Files are private to their owner: the download route checks the session and
 * refuses another account's file. Names are stored as-is (UTF-8) while the
 * on-disk name is a random id, so nothing user-supplied reaches the filesystem.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.TURBOO_DATA_DIR || path.join(import.meta.dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const MAX_FILE_BYTES = Number(process.env.TURBOO_MAX_FILE_MB || 20) * 1024 * 1024;

export function initFiles(db) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id         TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name       TEXT NOT NULL,
      type       TEXT NOT NULL,
      size       INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

export function saveFile(db, userId, buffer, type, name) {
  const id = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(UPLOAD_DIR, id), buffer, { mode: 0o600 });
  db.prepare('INSERT INTO files (id, user_id, name, type, size, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, userId, String(name || 'file').slice(0, 120), String(type || 'application/octet-stream').slice(0, 100), buffer.length, Date.now());
  return { id, name, type, size: buffer.length };
}

export function getFile(db, userId, id) {
  const row = db.prepare('SELECT * FROM files WHERE id = ? AND user_id = ?').get(String(id || ''), userId);
  if (!row) return null;
  try {
    return { ...row, buffer: fs.readFileSync(path.join(UPLOAD_DIR, row.id)) };
  } catch {
    return null;
  }
}

/** Attachment descriptor the model can see (text notes for non-images). */
const TEXT_EXT = /\.(txt|md|csv|json|log|yml|yaml|xml|html|css|js|ts|py|sql)$/i;

/** Files whose text can be read directly (no PDF/Office extraction here). */
function readableText(f) {
  const type = String(f.type || '');
  const name = String(f.name || '');
  if (type.startsWith('text/') || TEXT_EXT.test(name)) return true;
  return type === 'application/json';
}

export function describeFiles(files) {
  if (!files || !files.length) return '';
  const lines = [];
  const bodies = [];

  for (const f of files) {
    const type = String(f.type || '');
    if (type.startsWith('image/')) { lines.push('- صورة: ' + f.name); continue; }
    if (type.startsWith('audio/')) { lines.push('- مقطع صوتي: ' + f.name); continue; }
    if (type.startsWith('video/')) { lines.push('- فيديو: ' + f.name); continue; }

    lines.push('- ملف: ' + f.name + ' (' + type + ')');
    if (readableText(f) && f.buffer) {
      const text = f.buffer.toString('utf8').slice(0, 4000);
      bodies.push('[محتوى ' + f.name + ']\n' + text);
    }
  }

  let out = '\n\n[مرفقات الرسالة]\n' + lines.join('\n');
  if (bodies.length) out += '\n\n' + bodies.join('\n\n');
  return out;
}

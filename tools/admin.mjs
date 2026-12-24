/**
 * Small admin CLI for the local database.
 *
 * Useful while testing: the first account to register becomes the admin, so you
 * can test with a throw-away email and later move the admin role to your real
 * address without deleting anything.
 *
 *   node tools/admin.mjs list
 *   node tools/admin.mjs promote owner@example.com
 *   node tools/admin.mjs demote  test@example.com
 */
import { db } from '../db.js';

const [cmd, arg] = process.argv.slice(2);

const rows = () => db.prepare(`
  SELECT u.id, u.email, u.role, u.disabled, u.created_at,
         (SELECT COUNT(*) FROM providers p WHERE p.user_id = u.id) AS providers
  FROM users u ORDER BY u.id ASC
`).all();

function list() {
  const all = rows();
  if (!all.length) {
    console.log('(no accounts yet — the first signup will become admin)');
    return;
  }
  console.log('id   role    providers  disabled  email');
  for (const u of all) {
    console.log(
      String(u.id).padEnd(4),
      String(u.role).padEnd(7),
      String(u.providers).padEnd(10),
      String(u.disabled ? 'yes' : 'no').padEnd(9),
      u.email,
    );
  }
}

function setRole(email, role) {
  const mail = String(email || '').trim().toLowerCase();
  if (!mail) throw new Error('email required');
  const found = db.prepare('SELECT id, email, role FROM users WHERE email = ?').get(mail);
  if (!found) {
    console.error(`no account for ${mail}`);
    console.error('existing accounts:');
    list();
    process.exit(1);
  }
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, found.id);
  console.log(`${mail}: ${found.role} → ${role}`);
}

try {
  switch (cmd) {
    case 'list':
      list();
      break;
    case 'promote':
      setRole(arg, 'admin');
      break;
    case 'demote':
      setRole(arg, 'user');
      break;
    default:
      console.log('usage:');
      console.log('  node tools/admin.mjs list');
      console.log('  node tools/admin.mjs promote <email>');
      console.log('  node tools/admin.mjs demote  <email>');
      process.exit(cmd ? 1 : 0);
  }
} catch (e) {
  console.error('error: ' + e.message);
  process.exit(1);
}

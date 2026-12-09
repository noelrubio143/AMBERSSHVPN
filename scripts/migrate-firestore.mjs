// Isang beses lang tatakbuhin: kinokopya ang LAHAT ng data sa Firestore papunta sa SQLite.
//   cd /opt/ambersshvpn && node scripts/migrate-firestore.mjs            (kopya, hindi binubura ang Firestore)
//   node scripts/migrate-firestore.mjs --dry                              (bilang lang, walang isusulat)
// Kailangan ng FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY sa .env.production (nandoon na).
// Ligtas ulitin: ang kasalukuyang dokumento sa SQLite ay napapalitan ng galing Firestore.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const envFile = path.join(process.cwd(), '.env.production');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
const DRY = process.argv.includes('--dry');
const { FIREBASE_PROJECT_ID: pid, FIREBASE_CLIENT_EMAIL: email, FIREBASE_PRIVATE_KEY: key } = process.env;
if (!pid || !email || !key) { console.error('Kulang ang FIREBASE_* sa .env.production'); process.exit(1); }

const admin = require('firebase-admin');
admin.initializeApp({ credential: admin.credential.cert({ projectId: pid, clientEmail: email, privateKey: key.replace(/\\n/g, '\n') }) });
const fs_ = admin.firestore();

const Database = require('better-sqlite3');
const dbPath = process.env.DB_PATH || path.join(process.cwd(), 'data', 'amber.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const sql = new Database(dbPath);
sql.pragma('journal_mode = WAL');
sql.exec(`CREATE TABLE IF NOT EXISTS docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection,id)) WITHOUT ROWID`);
const put = sql.prepare('INSERT INTO docs(collection,id,data) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data');

// Anumang Timestamp ng Firestore ay ginagawang ISO string (ISO string na ang gamit ng backend, pero para sigurado).
const norm = (v) => {
  if (v && typeof v.toDate === 'function') return v.toDate().toISOString();
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  return v;
};

// rateLimits: hindi na kailangan (pansamantalang counter lang).
const COLLECTIONS = ['users', 'payments', 'orders', 'manual_grants', 'adminDevices'];
let grand = 0;
for (const col of COLLECTIONS) {
  let last = null, count = 0;
  for (;;) {
    let q = fs_.collection(col).orderBy(admin.firestore.FieldPath.documentId()).limit(500);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    if (!DRY) sql.transaction(() => snap.docs.forEach((d) => put.run(col, d.id, JSON.stringify(norm(d.data())))))();
    count += snap.size;
    last = snap.docs[snap.docs.length - 1];
    if (snap.size < 500) break;
  }
  grand += count;
  const inDb = sql.prepare('SELECT COUNT(*) n FROM docs WHERE collection=?').get(col).n;
  console.log(`${col.padEnd(14)} Firestore: ${String(count).padStart(6)}   SQLite: ${String(inDb).padStart(6)}${DRY ? '  (dry-run)' : ''}`);
}
console.log(DRY ? `Dry-run tapos (${grand} dokumento).` : `Tapos: ${grand} dokumento ang nakopya sa ${dbPath}`);
process.exit(0);

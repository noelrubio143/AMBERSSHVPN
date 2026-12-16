// Storage for the in-app "ML-style" updates (resource patches + APK).
// Files live on the VPS disk next to the SQLite database:  <data dir>/patches/
//   files/<name>      finished uploads
//   files/<name>.part chunks of an upload that is still running (resumable)
//   manifest.json     what the app sees (written only by "publish")
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const DATA_DIR = path.dirname(process.env.DB_PATH || path.join(process.cwd(), 'data', 'amber.db'));
export const PATCH_DIR = process.env.PATCH_DIR || path.join(DATA_DIR, 'patches');
export const FILES_DIR = path.join(PATCH_DIR, 'files');
const MANIFEST = path.join(PATCH_DIR, 'manifest.json');

export const MAX_FILE_BYTES = 400 * 1024 * 1024;

export function ensureDirs() {
  fs.mkdirSync(FILES_DIR, { recursive: true });
}

// Only plain file names: no slashes, no dots at the start, nothing weird.
export function safeName(name) {
  const n = String(name || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(n)) return null;
  if (n.endsWith('.part') || n.includes('..')) return null;
  return n;
}

export function filePath(name) {
  return path.join(FILES_DIR, name);
}

export function sha256File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

export function readManifest() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  } catch {
    return { patchVersion: 0, notes: '', publishedAt: null, files: [], apk: null };
  }
}

export function writeManifest(m) {
  ensureDirs();
  const tmp = MANIFEST + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(m));
  fs.renameSync(tmp, MANIFEST); // atomic: the app never sees a half-written manifest
}

export async function listStored() {
  ensureDirs();
  const out = [];
  for (const f of fs.readdirSync(FILES_DIR)) {
    if (f.endsWith('.part')) continue;
    const p = filePath(f);
    const st = fs.statSync(p);
    out.push({ name: f, size: st.size, uploadedAt: st.mtime.toISOString() });
  }
  return out.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

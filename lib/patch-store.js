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
const META_DIR = path.join(PATCH_DIR, 'meta');

export const MAX_FILE_BYTES = 400 * 1024 * 1024;

export function ensureDirs() {
  fs.mkdirSync(FILES_DIR, { recursive: true });
  fs.mkdirSync(META_DIR, { recursive: true });
}

// Version of an uploaded APK (read by the Manager from the APK itself) is remembered next to the file,
// so Publish still works after the Manager was closed or the file is picked again later.
export function writeMeta(name, versionCode, versionName) {
  ensureDirs();
  fs.writeFileSync(path.join(META_DIR, name + '.json'), JSON.stringify({ versionCode, versionName }));
}

export function readMeta(name) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(META_DIR, name + '.json'), 'utf8'));
    const versionCode = parseInt(m.versionCode, 10);
    return versionCode > 0 ? { versionCode, versionName: String(m.versionName || '').slice(0, 40) } : null;
  } catch {
    return null;
  }
}

export function deleteMeta(name) {
  try { fs.unlinkSync(path.join(META_DIR, name + '.json')); } catch {}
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
    if (!fs.statSync(p).isFile()) continue;
    const st = fs.statSync(p);
    const meta = f.toLowerCase().endsWith('.apk') ? readMeta(f) : null;
    out.push({
      name: f,
      size: st.size,
      uploadedAt: st.mtime.toISOString(),
      versionCode: meta ? meta.versionCode : 0,
      versionName: meta ? meta.versionName : '',
    });
  }
  return out.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

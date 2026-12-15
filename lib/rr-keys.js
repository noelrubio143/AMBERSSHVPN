// RR03: ang key ng .rr file ay naka-store DITO sa VPS (SQLite), hindi sa file at hindi sa APK.
// - Ang owner (AMBER CUSTOM export) ay nagre-register ng (fileId, key) gamit ang x-admin-key.
// - Ang customer app ay humihingi ng key para sa fileId; sealed ito para sa one-time key ng app (ECDH),
//   kaya hindi mababasa ng nag-sniff. May limit sa bilang ng device kada file, expiry, at revoke.
import crypto from 'crypto';
import { sql } from '@/lib/db';

const COLLECTION = 'rrkeys';
const SALT = Buffer.from('amber-rrkey-v1-salt');
const INFO = Buffer.from('amber-rrkey-v1-key');
const MAX_SKEW_MS = 2 * 60 * 1000;

export const FILE_ID_RE = /^[0-9a-f]{32}$/;

const getStmt = sql.prepare('SELECT data FROM docs WHERE collection=? AND id=?');
const putStmt = sql.prepare(
  'INSERT INTO docs(collection,id,data) VALUES(?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data'
);

// Naka-encrypt ang key sa DB (derived sa ADMIN_SECRET). Huwag palitan ang ADMIN_SECRET nang hindi nagre-register ulit.
function wrapKey() {
  const s = process.env.ADMIN_SECRET || '';
  if (s.length < 16) throw new Error('ADMIN_SECRET missing');
  return crypto.createHash('sha256').update('rrkey-wrap|' + s).digest();
}
function wrap(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', wrapKey(), iv);
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]).toString('base64');
}
function unwrap(b64) {
  const raw = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', wrapKey(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]);
}

const read = (fileId) => {
  const row = getStmt.get(COLLECTION, fileId);
  return row ? JSON.parse(row.data) : null;
};
const write = (fileId, doc) => putStmt.run(COLLECTION, fileId, JSON.stringify(doc));

export function registerKey({ fileId, keyB64, expiryMs, maxDevices }) {
  const key = Buffer.from(String(keyB64), 'base64');
  if (!FILE_ID_RE.test(fileId) || key.length !== 32) throw new Error('bad input');
  const max = Math.min(Math.max(parseInt(maxDevices || process.env.RRKEY_MAX_DEVICES || '3', 10) || 3, 1), 50);
  write(fileId, {
    key: wrap(key),
    expiryMs: Number(expiryMs) > 0 ? Number(expiryMs) : 0,
    maxDevices: max,
    devices: [],
    revoked: false,
    createdAt: new Date().toISOString(),
  });
  return { maxDevices: max };
}

export function revokeKey(fileId) {
  const doc = read(fileId);
  if (!doc) return false;
  doc.revoked = true;
  write(fileId, doc);
  return true;
}

export function resetDevices(fileId) {
  const doc = read(fileId);
  if (!doc) return false;
  doc.devices = [];
  write(fileId, doc);
  return true;
}

export function keyStatus(fileId) {
  const doc = read(fileId);
  if (!doc) return null;
  return {
    revoked: doc.revoked,
    expiryMs: doc.expiryMs,
    maxDevices: doc.maxDevices,
    devicesUsed: doc.devices.length,
    createdAt: doc.createdAt,
  };
}

// Isang transaction para hindi malampasan ang limit ng device kapag sabay-sabay ang request.
const claimTx = sql.transaction((fileId, devicePub) => {
  const doc = read(fileId);
  if (!doc) return { ok: false, status: 404, error: 'Config not found.' };
  if (doc.revoked) return { ok: false, status: 403, error: 'This config was revoked.' };
  if (doc.expiryMs > 0 && Date.now() > doc.expiryMs) return { ok: false, status: 403, error: 'Config expired.' };
  if (!doc.devices.includes(devicePub)) {
    if (doc.devices.length >= doc.maxDevices) {
      return { ok: false, status: 403, error: 'Device limit reached for this file. Ask the owner.' };
    }
    doc.devices.push(devicePub);
    write(fileId, doc);
  }
  return { ok: true, key: unwrap(doc.key) };
});
export const claimKey = (fileId, devicePub) => claimTx(fileId, devicePub);

export const epkHashOf = (epk) => crypto.createHash('sha256').update(epk, 'utf8').digest('base64url');

// Device binding: pirma ng Keystore key ng phone sa  "rrkey|<fileId>|<ts>|<sha256(epk)>"
export function verifyRrSig(fileId, body, epkHash) {
  const { pub, sig, ts } = body || {};
  if (!pub || !sig || !ts) return { ok: false };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() - t) > MAX_SKEW_MS) return { ok: false };
  try {
    const k = crypto.createPublicKey({ key: Buffer.from(String(pub), 'base64'), format: 'der', type: 'spki' });
    if (k.asymmetricKeyType !== 'ec') return { ok: false };
    const data = Buffer.from(`rrkey|${fileId}|${t}|${epkHash}`);
    if (!crypto.verify('sha256', data, k, Buffer.from(String(sig), 'base64'))) return { ok: false };
    return { ok: true, pub: Buffer.from(String(pub), 'base64').toString('base64') };
  } catch {
    return { ok: false };
  }
}

// Ang key ay sealed para sa one-time public key ng app (ECDH P-256 + HKDF + AES-256-GCM, AAD = fileId).
export function sealKey(keyBuf, epkB64, fileId) {
  const clientPub = crypto.createPublicKey({ key: Buffer.from(epkB64, 'base64'), format: 'der', type: 'spki' });
  if (clientPub.asymmetricKeyType !== 'ec' || clientPub.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('bad client key');
  }
  const eph = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: clientPub });
  const k = Buffer.from(crypto.hkdfSync('sha256', shared, SALT, INFO, 32));
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  c.setAAD(Buffer.from(fileId, 'utf8'));
  const ct = Buffer.concat([c.update(keyBuf), c.final(), c.getAuthTag()]);
  return {
    v: 1,
    spk: eph.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
  };
}

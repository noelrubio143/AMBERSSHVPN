import crypto from 'crypto';

const SALT = Buffer.from('amber-config-v2-salt');
const INFO = Buffer.from('amber-config-v2-key');
// Walang fallback. Kailangang nakalagay ang CONFIG_FILE_SECRET sa Vercel (random, hindi pareho ng luma).
function fileSecret() {
  const s = process.env.CONFIG_FILE_SECRET || '';
  if (s.length < 16) throw new Error('CONFIG_FILE_SECRET is missing or too short');
  return s;
}

export function sealEnabled() {
  return !!process.env.CONFIG_SIGN_PRIVATE;
}

// Ang file sa repo ay Base64( IV[12] + ciphertext + tag ) (VBPublishCrypto) o plain JSON.
export function readStoredConfig(body) {
  const t = String(body).trim();
  if (t.startsWith('{')) return t;
  const raw = Buffer.from(t, 'base64');
  if (raw.length <= 12 + 16) throw new Error('stored config too short');
  const key = crypto.createHash('sha256').update(fileSecret(), 'utf8').digest();
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(raw.length - 16));
  const out = Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8');
  if (!out.startsWith('{')) throw new Error('stored config is not JSON');
  return out;
}

// clientPubB64: one-time public key ng app. Naka-bind ang userId sa ciphertext at signature.
export function sealConfig(plainJson, clientPubB64, userId) {
  const clientPub = crypto.createPublicKey({ key: Buffer.from(clientPubB64, 'base64'), format: 'der', type: 'spki' });
  if (clientPub.asymmetricKeyType !== 'ec' || clientPub.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('bad client key');
  }
  const eph = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const shared = crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: clientPub });
  const key = Buffer.from(crypto.hkdfSync('sha256', shared, SALT, INFO, 32));

  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(userId, 'utf8'));
  const ct = Buffer.concat([c.update(plainJson, 'utf8'), c.final(), c.getAuthTag()]);

  const spk = eph.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const ivB = iv.toString('base64');
  const ctB = ct.toString('base64');
  const signKey = crypto.createPrivateKey({ key: Buffer.from(process.env.CONFIG_SIGN_PRIVATE, 'base64'), format: 'der', type: 'pkcs8' });
  const sig = crypto.sign('sha256', Buffer.from(`${spk}.${ivB}.${ctB}.${userId}`, 'utf8'), signKey).toString('base64');
  return { v: 2, spk, iv: ivB, ct: ctB, sig };
}

import crypto from 'crypto';

// Device binding for /api/panel-token.
// The app keeps an EC P-256 key in the Android Keystore (the private key can not be exported) and signs
//   "panel-token|<userId>|<ts>"  with it. The first valid request binds that public key to the userId;
// after that a copied userId alone (without the phone's key) can not get a panel token.
//
// Env (Vercel):
//   REQUIRE_DEVICE_SIG = "on"  -> requests without a valid signature are refused (426). Leave unset/"off"
//                                 until most users updated the app (old apps send no signature).
//   APP_CERT_SHA256    = comma-separated SHA-256 fingerprints (hex, any case, ':' allowed) of YOUR release
//                        signing certificate. Optional. If set, the cert hash sent by the app must match.
//                        NOTE: the app reports it about itself, so this only stops casual repackaging
//                        (a modified APK can lie). Real proof needs Play Integrity.
const MAX_SKEW_MS = 2 * 60 * 1000;

export const requireSig = () => (process.env.REQUIRE_DEVICE_SIG || '').toLowerCase() === 'on';

const norm = (h) => String(h || '').replace(/[^0-9a-f]/gi, '').toLowerCase();

export function allowedCerts() {
  return (process.env.APP_CERT_SHA256 || '').split(',').map(norm).filter((x) => x.length === 64);
}

// Returns { ok, pub, reason }. `pub` is the normalised base64 public key (X.509 SPKI DER).
// purpose/extra let one Keystore key sign different requests without the signatures being reusable across them:
//   panel-token : data = "panel-token|<userId>|<ts>"                (unchanged, old apps keep working)
//   account     : data = "account|<userId>|<ts>|<extra>"            (extra = "<server>|<sha256(epk)>")
export function verifyDeviceSig(userId, body, purpose = 'panel-token', extra = '') {
  const { pub, sig, ts, cert } = body || {};
  if (!pub || !sig || !ts) return { ok: false, reason: 'missing' };
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(Date.now() - t) > MAX_SKEW_MS) return { ok: false, reason: 'stale' };
  const certs = allowedCerts();
  if (certs.length && !certs.includes(norm(cert))) return { ok: false, reason: 'cert' };
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(String(pub), 'base64'), format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec') return { ok: false, reason: 'key' };
    const data = Buffer.from(`${purpose}|${userId}|${t}` + (extra ? `|${extra}` : ''));
    const good = crypto.verify('sha256', data, key, Buffer.from(String(sig), 'base64'));
    if (!good) return { ok: false, reason: 'sig' };
    return { ok: true, pub: Buffer.from(String(pub), 'base64').toString('base64') };
  } catch {
    return { ok: false, reason: 'bad' };
  }
}

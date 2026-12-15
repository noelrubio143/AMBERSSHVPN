import { LIMITS, clientIp, hit, tooMany } from '@/lib/rate-limit';
import { FILE_ID_RE, claimKey, epkHashOf, sealKey, verifyRrSig } from '@/lib/rr-keys';
import crypto from 'crypto';

export const dynamic = 'force-dynamic';

// Customer app: POST /api/rr-key  { fileId, epk, pub, sig, ts }
//   -> { v:1, spk, iv, ct }  (key ng .rr file, sealed para sa epk ng app na iyon lang)
// Limits: per IP, per file, at max na bilang ng device kada file (RRKEY_MAX_DEVICES, default 3).
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const IP_LIMIT = { max: 60, windowMs: 60 * 1000 };
const FILE_LIMIT = { max: 20, windowMs: 10 * 60 * 1000 };

export async function POST(req) {
  try {
    const ipRes = await hit('rrkeyip', clientIp(req), IP_LIMIT);
    if (!ipRes.ok) return tooMany(ipRes.retryAfter);

    const body = await req.json().catch(() => ({}));
    const fileId = String(body.fileId || '').toLowerCase();
    const epk = String(body.epk || '');
    if (!FILE_ID_RE.test(fileId) || epk.length < 80 || epk.length > 200) {
      return Response.json({ error: 'Bad request' }, { status: 400, headers: NO_STORE });
    }
    try {
      const k = crypto.createPublicKey({ key: Buffer.from(epk, 'base64'), format: 'der', type: 'spki' });
      if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('curve');
    } catch {
      return Response.json({ error: 'Bad request' }, { status: 400, headers: NO_STORE });
    }

    const fRes = await hit('rrkeyfile', fileId, FILE_LIMIT);
    if (!fRes.ok) return tooMany(fRes.retryAfter);

    const v = verifyRrSig(fileId, body, epkHashOf(epk));
    if (!v.ok) return Response.json({ error: 'Device check failed.' }, { status: 403, headers: NO_STORE });

    const r = claimKey(fileId, v.pub);
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status, headers: NO_STORE });

    return Response.json(sealKey(r.key, epk, fileId), { headers: NO_STORE });
  } catch (err) {
    console.error('rr-key error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

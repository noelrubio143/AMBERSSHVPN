import crypto from 'crypto';
import { getSubscription } from '@/lib/subscription';
import { adminDb } from '@/lib/firebase-admin';
import { verifyDeviceSig } from '@/lib/device-sig';
import { LIMITS, clientIp, hit, tooMany } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

// Step 1 of the per-device account flow ("dynamic accounts").
//
// The app asks for a short token (5 min) that lets THIS phone ask ONE VPS (server.py, POST /api/lease) for a
// short-lived SSH / OVPN / Xray account. Nothing about the account is stored in config.json.
//
// Body: { userId, server, epk, pub, sig, ts, cert }
//   server = host of the VPS the app is going to call (the token is only good for that host)
//   epk    = one-time public key of the app (base64 SPKI). Its SHA-256 is baked into the token, so the VPS only
//            answers to the app that holds the private half -> the plain-HTTP reply (port 8090) is unreadable
//            for anybody else, even if the token is captured.
//   sig    = Keystore signature over  "account|<userId>|<ts>|<server>|<sha256(epk)>"  (device binding)
//
// Needs the same PANEL_SECRET as /api/panel-token and /etc/trial-portal.secret on every VPS.
// Unlike panel-token, a signature is ALWAYS required here (new feature, no old apps to keep alive).
const TTL_SEC = 300;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const HOST_RE = /^[A-Za-z0-9.-]{1,253}$/;
const NO_STORE = { 'Cache-Control': 'private, no-store' };

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export async function POST(req) {
  try {
    const secret = process.env.PANEL_SECRET || '';
    if (secret.length < 24) return Response.json({ error: 'Server not configured' }, { status: 500 });

    const ipRes = await hit('acctip', clientIp(req), LIMITS.acctIp);
    if (!ipRes.ok) return tooMany(ipRes.retryAfter);

    const body = await req.json().catch(() => ({}));
    const userId = String(body.userId || '');
    const server = String(body.server || '').toLowerCase();
    const epk = String(body.epk || '');
    if (!ID_RE.test(userId) || !HOST_RE.test(server) || epk.length < 80 || epk.length > 200) {
      return Response.json({ error: 'Bad request' }, { status: 400, headers: NO_STORE });
    }

    const uRes = await hit('acctu', userId, LIMITS.acctUser);
    if (!uRes.ok) return tooMany(uRes.retryAfter);

    const { active, expiryMs } = await getSubscription(userId);
    if (!active) {
      return Response.json({ error: 'Subscribers only. Subscribe to connect.' }, { status: 403, headers: NO_STORE });
    }

    // The epk must be a real P-256 key (the VPS does ECDH with it).
    try {
      const k = crypto.createPublicKey({ key: Buffer.from(epk, 'base64'), format: 'der', type: 'spki' });
      if (k.asymmetricKeyType !== 'ec' || k.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('curve');
    } catch {
      return Response.json({ error: 'Bad request' }, { status: 400, headers: NO_STORE });
    }

    const epkHash = crypto.createHash('sha256').update(epk, 'utf8').digest('base64url');

    // Device binding: only the phone holding the bound Keystore key may get an account token.
    const v = verifyDeviceSig(userId, body, 'account', `${server}|${epkHash}`);
    if (!v.ok) {
      const msg = v.reason === 'missing' ? 'Please update the app.' : 'Device check failed.';
      return Response.json({ error: msg }, { status: v.reason === 'missing' ? 426 : 403, headers: NO_STORE });
    }
    const userRef = adminDb.collection('users').doc(userId);
    const snap = await userRef.get();
    const bound = snap.exists ? snap.data().devicePub : null;
    if (bound && bound !== v.pub) {
      return Response.json(
        { error: 'This device does not match the one linked to this account. Ask the owner to reset it.' },
        { status: 403, headers: NO_STORE }
      );
    }
    if (!bound) {
      await userRef.set({ devicePub: v.pub, deviceBoundAt: new Date().toISOString() }, { merge: true });
    }

    const payload = b64u(JSON.stringify({
      a: 'acct',
      d: userId,
      h: server,
      k: epkHash,
      e: Math.floor(Date.now() / 1000) + TTL_SEC,
      n: crypto.randomBytes(12).toString('hex'),
      se: expiryMs ? Math.floor(expiryMs / 1000) : 0,
    }));
    const sig = b64u(crypto.createHmac('sha256', secret).update(payload).digest());

    return Response.json({ token: `${payload}.${sig}`, expiresIn: TTL_SEC }, { headers: NO_STORE });
  } catch (err) {
    console.error('account-token error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

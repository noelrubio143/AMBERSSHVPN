import crypto from 'crypto';
import { getSubscription } from '@/lib/subscription';
import { adminDb } from '@/lib/firebase-admin';
import { verifyDeviceSig, requireSig } from '@/lib/device-sig';

// The app calls this when the user taps Panel / V2Ray. Only an ACTIVE subscriber gets a
// short-lived, one-time token. The panel servers (server.py) verify it with the same
// PANEL_SECRET (Vercel env var + /etc/trial-portal.secret on every VPS).
const TTL_SEC = 300;

const b64u = (buf) => Buffer.from(buf).toString('base64url');

export async function POST(req) {
  try {
    const secret = process.env.PANEL_SECRET || '';
    if (secret.length < 24) {
      return Response.json({ error: 'Server not configured' }, { status: 500 });
    }

    const body = await req.json().catch(() => ({}));
    const userId = String(body.userId || '');
    if (!/^[A-Za-z0-9-]{8,64}$/.test(userId)) {
      return Response.json({ error: 'Bad request' }, { status: 400 });
    }

    const { active, expiryMs } = await getSubscription(userId);
    if (!active) {
      return Response.json({ error: 'Subscribers only. Subscribe to open this link.' }, { status: 403 });
    }

    // Device binding: only the phone that holds the Keystore key may get a token for this userId.
    const sigBody = body.sig ? body : null;
    const v = sigBody ? verifyDeviceSig(userId, sigBody) : { ok: false, reason: 'missing' };
    if (!v.ok) {
      if (requireSig() || sigBody) {
        // A signature was sent but is wrong -> always refuse. No signature -> refuse only when REQUIRE_DEVICE_SIG=on.
        const msg = v.reason === 'missing' ? 'Please update the app.' : 'Device check failed.';
        return Response.json({ error: msg }, { status: v.reason === 'missing' ? 426 : 403 });
      }
      // Old app / no signature is tolerated only for users that never bound a device. Once bound, the key is
      // mandatory, so a copied userId can not just leave the signature out.
      const prev = await adminDb.collection('users').doc(userId).get();
      if (prev.exists && prev.data().devicePub) {
        return Response.json({ error: 'Device check failed.' }, { status: 403 });
      }
    } else {
      const userRef = adminDb.collection('users').doc(userId);
      const snap = await userRef.get();
      const bound = snap.exists ? snap.data().devicePub : null;
      if (bound && bound !== v.pub) {
        return Response.json(
          { error: 'This device does not match the one linked to this account. Ask the owner to reset it.' },
          { status: 403 }
        );
      }
      if (!bound) {
        await userRef.set({ devicePub: v.pub, deviceBoundAt: new Date().toISOString() }, { merge: true });
      }
    }

    const payload = b64u(JSON.stringify({
      a: 'panel',
      d: userId,
      e: Math.floor(Date.now() / 1000) + TTL_SEC,
      n: crypto.randomBytes(12).toString('hex'),
      se: expiryMs ? Math.floor(expiryMs / 1000) : 0,
    }));
    const sig = b64u(crypto.createHmac('sha256', secret).update(payload).digest());

    return Response.json({ token: `${payload}.${sig}`, expiresIn: TTL_SEC });
  } catch (err) {
    console.error('panel-token error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

import crypto from 'crypto';
import { getSubscription } from '@/lib/subscription';
import { readRepoFile } from '@/lib/github-file';
import { sealEnabled, readStoredConfig, sealConfig } from '@/lib/config-seal';
import { LIMITS, clientIp, hit, tooMany } from '@/lib/rate-limit';
import { adminDb } from '@/lib/firebase-admin';
import { verifyDeviceSig, requireSig } from '@/lib/device-sig';

export const dynamic = 'force-dynamic';

// The app calls:  GET /api/config?u=<deviceId>&pub=&sig=&ts=&cert=
// Active subscriber  -> config.json        (full config)
// Everyone else      -> config-trial.json  (if it exists in the repo), otherwise 403
// The GitHub token stays on the server. Nothing secret is in the APK.
//
// Device binding (same pattern as /api/panel-token, purpose "config"): a copied userId alone
// is no longer enough once a device has bound to it -- the request must be signed by the same
// Keystore key. Old apps (no pub/sig/ts) still work until REQUIRE_DEVICE_SIG=on, UNLESS this
// userId already has a bound device, in which case the signature becomes mandatory.

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const NO_STORE = 'private, no-store';

export async function GET(req) {
  try {
    // 1) per-IP limit first (also protects against garbage / guessing)
    const ipRes = await hit('cfgip', clientIp(req), LIMITS.configIp);
    if (!ipRes.ok) return tooMany(ipRes.retryAfter);

    const params = new URL(req.url).searchParams;
    const userId = params.get('u') || '';
    if (!ID_RE.test(userId)) {
      return Response.json({ error: 'Bad request' }, { status: 400 });
    }

    // 2) per-device limit (a real app asks only when the user taps UPDATE)
    const uRes = await hit('cfgu', userId, LIMITS.configUser);
    if (!uRes.ok) return tooMany(uRes.retryAfter);

    // 2b) device binding, read from query params since this is a GET request
    const sigBody = params.get('sig')
      ? { pub: params.get('pub'), sig: params.get('sig'), ts: params.get('ts'), cert: params.get('cert') }
      : null;
    const v = sigBody ? verifyDeviceSig(userId, sigBody, 'config') : { ok: false, reason: 'missing' };
    if (!v.ok) {
      if (requireSig() || sigBody) {
        const msg = v.reason === 'missing' ? 'Please update the app.' : 'Device check failed.';
        return Response.json({ error: msg }, { status: v.reason === 'missing' ? 426 : 403, headers: { 'Cache-Control': NO_STORE } });
      }
      // Old app / no signature tolerated only for userIds that never bound a device.
      const prev = await adminDb.collection('users').doc(userId).get();
      if (prev.exists && prev.data().devicePub) {
        return Response.json({ error: 'Device check failed.' }, { status: 403, headers: { 'Cache-Control': NO_STORE } });
      }
    } else {
      const userRef = adminDb.collection('users').doc(userId);
      const snap = await userRef.get();
      const bound = snap.exists ? snap.data().devicePub : null;
      if (bound && bound !== v.pub) {
        return Response.json(
          { error: 'This device does not match the one linked to this account. Ask the owner to reset it.' },
          { status: 403, headers: { 'Cache-Control': NO_STORE } }
        );
      }
      if (!bound) {
        await userRef.set({ devicePub: v.pub, deviceBoundAt: new Date().toISOString() }, { merge: true });
      }
    }

    const { active } = await getSubscription(userId);
    const tier = active ? 'full' : 'trial';
    const file = active ? 'config.json' : 'config-trial.json';

    const r = await readRepoFile(file);
    if (r.status === 404 && !active) {
      return Response.json({ error: 'Subscribers only.' }, { status: 403 });
    }
    if (r.status !== 200) {
      console.error('config: repo read failed', file, r.status);
      return Response.json({ error: 'Config unavailable' }, { status: 502 });
    }

    // ETag per tier + content, so a subscriber never gets a trial 304 (and vice versa).
    const etag = `"${tier}-${crypto.createHash('sha256').update(r.body).digest('hex').slice(0, 32)}"`;
    const given = (req.headers.get('if-none-match') || '').replace(/^W\//, '');
    if (given === etag) {
      return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': NO_STORE } });
    }

    // New apps (protocol v2) send a one-time public key; they get the config sealed + signed for that
    // request only. The APK holds no key that can decrypt anything.
    const epk = req.headers.get('x-amber-epk') || '';
    if (epk && sealEnabled()) {
      const sealed = sealConfig(readStoredConfig(r.body), epk, userId);
      return new Response(JSON.stringify(sealed), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': NO_STORE },
      });
    }

    // Old apps (no key header). Turn this off with LEGACY_CONFIG=off after everyone updated.
    if (process.env.LEGACY_CONFIG === 'off') {
      return Response.json({ error: 'Please update the app.' }, { status: 426, headers: { 'Cache-Control': NO_STORE } });
    }
    return new Response(r.body, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', ETag: etag, 'Cache-Control': NO_STORE },
    });
  } catch (err) {
    console.error('config error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

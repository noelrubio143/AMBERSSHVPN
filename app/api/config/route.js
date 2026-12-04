import crypto from 'crypto';
import { getSubscription } from '@/lib/subscription';
import { readRepoFile } from '@/lib/github-file';
import { sealEnabled, readStoredConfig, sealConfig } from '@/lib/config-seal';
import { LIMITS, clientIp, hit, tooMany } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

// The app calls:  GET /api/config?u=<deviceId>
// Active subscriber  -> config.json        (full config)
// Everyone else      -> config-trial.json  (if it exists in the repo), otherwise 403
// The GitHub token stays on the server. Nothing secret is in the APK.

const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const NO_STORE = 'private, no-store';

export async function GET(req) {
  try {
    // 1) per-IP limit first (also protects against garbage / guessing)
    const ipRes = await hit('cfgip', clientIp(req), LIMITS.configIp);
    if (!ipRes.ok) return tooMany(ipRes.retryAfter);

    const userId = new URL(req.url).searchParams.get('u') || '';
    if (!ID_RE.test(userId)) {
      return Response.json({ error: 'Bad request' }, { status: 400 });
    }

    // 2) per-device limit (a real app asks only when the user taps UPDATE)
    const uRes = await hit('cfgu', userId, LIMITS.configUser);
    if (!uRes.ok) return tooMany(uRes.retryAfter);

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

import crypto from 'crypto';
import { getSubscription } from '@/lib/subscription';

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

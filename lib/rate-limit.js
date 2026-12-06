import crypto from 'crypto';
import { adminDb } from '@/lib/firebase-admin';

// Simple fixed-window rate limiter kept in Firestore (collection "rateLimits").
// Vercel functions do not share memory, so the counters must live in a database.
//
// If Firestore fails we FAIL OPEN (let the request through) so real users are never locked out
// by a database hiccup. The error is logged.

const COLLECTION = 'rateLimits';
const WINDOW_MS = 60 * 1000;

// Many phones on Smart/Globe/DITO share ONE public IP (carrier NAT), so the per-IP limit must be
// generous. The per-device limit is the tight one: a real app asks for config only when you tap UPDATE.
export const LIMITS = {
  configIp: { max: 60, windowMs: WINDOW_MS },
  configUser: { max: 8, windowMs: WINDOW_MS },
  // /api/account-token: the app renews every few hours, so a device needs very few. Per-IP stays generous (carrier NAT).
  acctIp: { max: 120, windowMs: WINDOW_MS },
  acctUser: { max: 10, windowMs: 10 * WINDOW_MS },
};

export function clientIp(req) {
  const xff = req.headers.get('x-forwarded-for') || '';
  const first = xff.split(',')[0].trim();
  return first || req.headers.get('x-real-ip') || 'unknown';
}

const short = (s) => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 24);

// Returns { ok: true } or { ok: false, retryAfter: seconds }.
export async function hit(scope, key, { max, windowMs }, db = adminDb, now = Date.now()) {
  try {
    const windowIdx = Math.floor(now / windowMs);
    const ref = db.collection(COLLECTION).doc(`${scope}_${short(key)}_${windowIdx}`);
    const count = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const n = (snap.exists ? snap.data().n || 0 : 0) + 1;
      tx.set(ref, { n, scope, exp: (windowIdx + 2) * windowMs });
      return n;
    });
    if (count > max) {
      const retryAfter = Math.max(1, Math.ceil(((windowIdx + 1) * windowMs - now) / 1000));
      return { ok: false, retryAfter };
    }
    return { ok: true };
  } catch (err) {
    console.error('rate-limit error (failing open):', err);
    return { ok: true };
  }
}

export function tooMany(retryAfter) {
  return Response.json(
    { error: 'Too many requests. Try again later.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'private, no-store' } }
  );
}

// Removes old counters (exp already passed). Loops in batches of 500, up to MAX_BATCHES per run,
// so a big backlog is cleared in one go. Called from the daily cron AND from the admin cleanup.
const MAX_BATCHES = 10;
export async function cleanupRateLimits(db = adminDb, now = Date.now()) {
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const snap = await db.collection(COLLECTION).where('exp', '<', now).limit(500).get();
    if (snap.empty) break;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    total += snap.size;
    if (snap.size < 500) break;
  }
  return total;
}

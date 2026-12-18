import crypto from 'crypto';
import { adminDb } from '@/lib/firebase-admin';

// Referral program: invite 2 people. When 2 of them really avail (their GCash payment is APPROVED by the owner),
// the inviter gets REWARD_DAYS free days. Repeats for every 2 verified.
// Data lives in its own collections so the daily cleanup of "users"/"payments" can never erase it:
//   refCodes/{CODE}        -> { userId }                       (code -> owner)
//   refStats/{userId}      -> { code, verified, rewarded }     (owner's counters)
//   referrals/{referredId} -> { referrerId, code, status: 'pending'|'verified', createdAt, verifiedAt }
export const REWARD_PER = 2;
export const REWARD_DAYS = 15;
const DAY_MS = 24 * 60 * 60 * 1000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;

function randomCode() {
  const bytes = crypto.randomBytes(8);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

// Gets (or creates) the invite code of a user.
export async function ensureCode(userId) {
  const statRef = adminDb.collection('refStats').doc(userId);
  const snap = await statRef.get();
  if (snap.exists && snap.data().code) return snap.data();

  for (let i = 0; i < 8; i++) {
    const code = randomCode();
    try {
      await adminDb.collection('refCodes').doc(code).create({ userId, createdAt: new Date().toISOString() });
      const stats = { code, verified: 0, rewarded: 0 };
      await statRef.set(stats, { merge: true });
      return stats;
    } catch (err) {
      if (!(err && (err.code === 6 || /already exists/i.test(err.message || '')))) throw err;
    }
  }
  throw new Error('Could not create invite code');
}

// Called INSIDE approvePayment's transaction. `tx` is the transaction, `payerId` the user whose payment was approved.
// Counts the referral only once (first approved payment of that referred user) and, on every 2nd verified,
// adds REWARD_DAYS to the referrer's subscription. Returns { rewarded: true, referrerId } or null.
export async function onPaymentApproved(tx, payerId, now) {
  const refRef = adminDb.collection('referrals').doc(payerId);
  const refSnap = await tx.get(refRef);
  if (!refSnap.exists || refSnap.data().status !== 'pending') return null;
  const ref = refSnap.data();

  const statRef = adminDb.collection('refStats').doc(ref.referrerId);
  const statSnap = await tx.get(statRef);
  const stats = statSnap.exists ? statSnap.data() : { code: ref.code, verified: 0, rewarded: 0 };
  const verified = (stats.verified || 0) + 1;
  const due = Math.floor(verified / REWARD_PER) - (stats.rewarded || 0);

  tx.update(refRef, { status: 'verified', verifiedAt: now.toISOString() });

  let rewarded = false;
  const newStats = { ...stats, verified };
  if (due > 0) {
    const userRef = adminDb.collection('users').doc(ref.referrerId);
    const userSnap = await tx.get(userRef);
    const cur = userSnap.exists && userSnap.data().subscriptionExpiry ? new Date(userSnap.data().subscriptionExpiry) : now;
    const base = cur > now ? cur : now;
    const expiry = new Date(base.getTime() + due * REWARD_DAYS * DAY_MS);
    tx.set(userRef, { subscriptionExpiry: expiry.toISOString(), isPremium: true }, { merge: true });
    newStats.rewarded = (stats.rewarded || 0) + due;
    newStats.lastRewardAt = now.toISOString();
    rewarded = true;
  }
  tx.set(statRef, newStats, { merge: true });
  return rewarded ? { rewarded: true, referrerId: ref.referrerId } : null;
}

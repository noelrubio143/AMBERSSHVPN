import { adminDb } from '@/lib/firebase-admin';

// Returns { active, expiryMs }.
// A subscription is active only while users/{userId}.subscriptionExpiry is in the future.
// To give someone time (also for long / "unlimited-like" access), use "Give days" in AMBERMANAGER.
export async function getSubscription(userId) {
  const doc = await adminDb.collection('users').doc(userId).get();
  if (!doc.exists) return { active: false, expiryMs: 0 };

  const user = doc.data();
  const expiryMs = user.subscriptionExpiry ? new Date(user.subscriptionExpiry).getTime() : 0;
  const active = expiryMs > Date.now();
  return { active, expiryMs: active ? expiryMs : 0 };
}

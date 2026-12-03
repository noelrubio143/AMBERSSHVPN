import { adminDb } from '@/lib/firebase-admin';

// Returns { active, expiryMs } - expiryMs = 0 means unlimited.
// For an unlimited account: Firebase Console -> Firestore -> users/{userId},
// add boolean field `unlimited` = true.
export async function getSubscription(userId) {
  const doc = await adminDb.collection('users').doc(userId).get();
  if (!doc.exists) return { active: false, expiryMs: 0 };

  const user = doc.data();
  if (user.unlimited === true) return { active: true, expiryMs: 0 };

  const expiryMs = user.subscriptionExpiry ? new Date(user.subscriptionExpiry).getTime() : 0;
  const active = expiryMs > Date.now();
  return { active, expiryMs: active ? expiryMs : 0 };
}

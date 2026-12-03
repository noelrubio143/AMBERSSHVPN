import { adminDb } from '@/lib/firebase-admin';

// Same rules as app/user-status/[userId]/route.js (keep the two in sync).
const ADMIN_USER_IDS = [
  '7550dd01-e223-491e-acb3-43fe8f4e3d2b',
];

// Returns { active, expiryMs } - expiryMs = 0 means unlimited.
export async function getSubscription(userId) {
  if (ADMIN_USER_IDS.includes(userId)) return { active: true, expiryMs: 0 };

  const doc = await adminDb.collection('users').doc(userId).get();
  if (!doc.exists) return { active: false, expiryMs: 0 };

  const user = doc.data();
  if (user.unlimited === true) return { active: true, expiryMs: 0 };

  const expiryMs = user.subscriptionExpiry ? new Date(user.subscriptionExpiry).getTime() : 0;
  const active = expiryMs > Date.now();
  return { active, expiryMs: active ? expiryMs : 0 };
}

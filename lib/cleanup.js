import { admin, adminDb } from '@/lib/firebase-admin';

// Auto-clean rules for the "payments" collection:
//  1. status "rejected" for more than REJECTED_KEEP_HOURS -> deleted (kept a while so the user's app can still show "rejected")
//  2. status "pending" for more than PENDING_MAX_DAYS    -> deleted (never paid / never approved)
//  3. status "approved" AND the user's subscription already expired -> deleted
//  4. manual_grants (log of "Give days") whose granted time already ran out -> deleted
// An approved payment whose subscription is still active is NEVER deleted.
export const PENDING_MAX_DAYS = 3;
export const REJECTED_KEEP_HOURS = 24;
const DAY_MS = 24 * 60 * 60 * 1000;

// true only when the user doc has a real expiry date that is already in the past.
export function subscriptionExpired(userSnap) {
  if (!userSnap || !userSnap.exists) return false;
  const u = userSnap.data();
  if (u.unlimited === true) return false;
  if (!u.subscriptionExpiry) return false;
  return new Date(u.subscriptionExpiry).getTime() <= Date.now();
}

async function deleteRefs(refs) {
  for (let i = 0; i < refs.length; i += 400) {
    const batch = adminDb.batch();
    refs.slice(i, i + 400).forEach((r) => batch.delete(r));
    await batch.commit();
  }
  return refs.length;
}

export async function cleanupPayments() {
  const payments = adminDb.collection('payments');
  const cutoff = Date.now() - PENDING_MAX_DAYS * DAY_MS;
  const counts = { rejected: 0, pending: 0, expired: 0, grants: 0 };

  // 1) rejected
  const rej = await payments.where('status', '==', 'rejected').limit(500).get();
  const rejCutoff = Date.now() - REJECTED_KEEP_HOURS * 60 * 60 * 1000;
  const oldRej = rej.docs.filter((d) => {
    const x = d.data();
    return new Date(x.rejectedAt || x.createdAt || 0).getTime() < rejCutoff;
  });
  counts.rejected = await deleteRefs(oldRej.map((d) => d.ref));

  // 2) pending for too long
  const pen = await payments.where('status', '==', 'pending').limit(500).get();
  const stale = pen.docs.filter((d) => new Date(d.data().createdAt || 0).getTime() < cutoff);
  counts.pending = await deleteRefs(stale.map((d) => d.ref));

  // 3) approved, but the subscription of that user already expired
  let last = null;
  for (let page = 0; page < 4; page++) {
    let q = payments
      .where('status', '==', 'approved')
      .orderBy(admin.firestore.FieldPath.documentId())
      .limit(500);
    if (last) q = q.startAfter(last);
    const snap = await q.get();
    if (snap.empty) break;
    last = snap.docs[snap.docs.length - 1];

    const userIds = [...new Set(snap.docs.map((d) => d.data().userId).filter(Boolean))];
    const userSnaps = userIds.length
      ? await adminDb.getAll(...userIds.map((id) => adminDb.collection('users').doc(id)))
      : [];
    const expiredUsers = new Set(userSnaps.filter(subscriptionExpired).map((s) => s.id));

    const dead = snap.docs.filter((d) => expiredUsers.has(d.data().userId));
    counts.expired += await deleteRefs(dead.map((d) => d.ref));

    if (snap.size < 500) break;
  }

  // 4) manual grants (Give days) that already expired. ISO dates compare correctly as text.
  const nowIso = new Date().toISOString();
  for (let i = 0; i < 10; i++) {
    const snap = await adminDb
      .collection('manual_grants')
      .where('newExpiry', '<', nowIso)
      .limit(400)
      .get();
    if (snap.empty) break;
    counts.grants += await deleteRefs(snap.docs.map((d) => d.ref));
    if (snap.size < 400) break;
  }

  // "total" only counts payments, so the manager's "Auto-deleted N payment(s)" message stays correct.
  return { ...counts, total: counts.rejected + counts.pending + counts.expired };
}

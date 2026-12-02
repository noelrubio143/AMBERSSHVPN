import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse } from '@/lib/payments';

const LIMIT = 500;

// Admin only: every customer who availed (approved payments), newest first.
// The document ID is the GCash reference number = the customer's RESTORE CODE.
//
//   GET /api/admin/transactions            -> all approved payments (max 500)
//   GET /api/admin/transactions?q=<text>   -> look up one GCash reference or one user ID
//                                             (any status, also finds payments not in the list above)
export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const q = (new URL(req.url).searchParams.get('q') || '').trim();
    const payments = adminDb.collection('payments');
    let docs = [];

    if (q) {
      const refId = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const [byRef, byUser] = await Promise.all([
        refId ? payments.doc(refId).get() : Promise.resolve(null),
        payments.where('userId', '==', q).limit(LIMIT).get(),
      ]);
      if (byRef && byRef.exists) docs.push(byRef);
      byUser.docs.forEach((d) => {
        if (!docs.some((x) => x.id === d.id)) docs.push(d);
      });
    } else {
      const snap = await payments.where('status', '==', 'approved').limit(LIMIT).get();
      docs = snap.docs;
    }

    // Subscription expiry of each customer, so the app can show Active / Expired.
    const userIds = [...new Set(docs.map((d) => d.data().userId).filter(Boolean))];
    const userSnaps = userIds.length
      ? await adminDb.getAll(...userIds.map((id) => adminDb.collection('users').doc(id)))
      : [];
    const expiryOf = new Map(
      userSnaps.map((s) => [s.id, s.exists ? s.data().subscriptionExpiry || null : null])
    );

    const when = (t) => (t.paidAt || t.createdAt ? new Date(t.paidAt || t.createdAt).getTime() : 0);
    const transactions = docs
      .map((d) => {
        const x = d.data();
        const expiry = expiryOf.get(x.userId) || null;
        return {
          reference: d.id,
          userId: x.userId || '',
          months: x.months ?? 1,
          amount: x.amount ?? 0,
          status: x.status || 'pending',
          granted: !!x.granted,
          createdAt: x.createdAt || null,
          paidAt: x.paidAt || null,
          subscriptionExpiry: expiry,
          active: expiry ? new Date(expiry).getTime() > Date.now() : false,
        };
      })
      .sort((a, b) => when(b) - when(a));

    return Response.json({ transactions });
  } catch (err) {
    return errorResponse(err);
  }
}

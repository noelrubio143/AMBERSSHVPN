import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';

// Admin only. Body: { reference, userId }
// Loads (restores) the subscription of an approved payment onto the customer's NEW user ID,
// so the customer does not have to use "Restore purchase" themselves.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';

    if (!reference) throw new HttpError(400, 'Missing reference');
    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');

    let payDoc = await adminDb.collection('payments').doc(reference).get();
    if (!payDoc.exists) payDoc = await adminDb.collection('orders').doc(reference).get();
    if (!payDoc.exists) throw new HttpError(404, 'Receipt code not found');

    const pay = payDoc.data();
    if (!pay.granted) throw new HttpError(400, 'This payment was never approved');

    const origDoc = await adminDb.collection('users').doc(pay.userId).get();
    if (!origDoc.exists || !origDoc.data().subscriptionExpiry) {
      throw new HttpError(404, 'No subscription found for this receipt code');
    }
    const { subscriptionExpiry, isPremium } = origDoc.data();

    await adminDb
      .collection('users')
      .doc(userId)
      .set({ subscriptionExpiry, isPremium: isPremium !== false }, { merge: true });

    return Response.json({
      success: true,
      subscriptionExpiry,
      active: new Date(subscriptionExpiry).getTime() > Date.now(),
    });
  } catch (err) {
    return errorResponse(err);
  }
}

import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';
import { subscriptionExpired } from '@/lib/cleanup';

// Admin only. Body: { reference }
// Deletes the payment record from Firebase.
// Allowed: pending / rejected (not paid), or approved but the subscription already expired.
// Blocked: approved payment whose subscription is still active.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    if (!reference) throw new HttpError(400, 'Missing reference');

    const ref = adminDb.collection('payments').doc(reference);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Payment not found');

    const pay = snap.data();
    if (pay.status === 'approved') {
      const userSnap = await adminDb.collection('users').doc(pay.userId).get();
      if (!subscriptionExpired(userSnap)) {
        throw new HttpError(409, 'Paid and still active, cannot delete');
      }
    }

    await ref.delete();
    return Response.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

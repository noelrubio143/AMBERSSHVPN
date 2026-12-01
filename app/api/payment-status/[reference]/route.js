import { adminDb } from '@/lib/firebase-admin';
import { errorResponse, HttpError } from '@/lib/payments';

// The app polls this after submitting a reference number.
export async function GET(req, { params }) {
  try {
    const reference = String(params.reference || '').toUpperCase();
    const snap = await adminDb.collection('payments').doc(reference).get();
    if (!snap.exists) throw new HttpError(404, 'Payment not found');

    const pay = snap.data();
    let subscriptionExpiry = null;
    if (pay.granted && pay.userId) {
      const userSnap = await adminDb.collection('users').doc(pay.userId).get();
      if (userSnap.exists) subscriptionExpiry = userSnap.data().subscriptionExpiry || null;
    }

    return Response.json({
      reference,
      status: pay.status || 'pending',
      granted: !!pay.granted,
      subscriptionExpiry,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

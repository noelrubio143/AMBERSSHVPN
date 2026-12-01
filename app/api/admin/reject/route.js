import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';

// Admin only. Body: { reference }  (fake or wrong reference number, no money received)
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    if (!reference) throw new HttpError(400, 'Missing reference');

    const ref = adminDb.collection('payments').doc(reference);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'Payment not found');
    if (snap.data().status === 'approved') throw new HttpError(409, 'Already approved, cannot reject');

    await ref.update({ status: 'rejected', granted: false, rejectedAt: new Date().toISOString() });
    return Response.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

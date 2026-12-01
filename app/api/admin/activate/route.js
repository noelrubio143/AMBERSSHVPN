import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { MAX_MONTHS, priceFor } from '@/lib/plans';
import { approvePayment, errorResponse, HttpError, isAlreadyExists } from '@/lib/payments';

const REF_RE = /^[A-Z0-9]{8,30}$/;

// Admin only. Activate a user directly (customer sent you the reference by chat).
// Body: { userId, months, reference }
// The reference is saved too, so the same GCash receipt can't be used twice.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const months = Number(body.months);
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';

    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');
    if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) throw new HttpError(400, 'Invalid plan');
    if (!REF_RE.test(reference)) throw new HttpError(400, 'Invalid reference number');

    try {
      await adminDb.collection('payments').doc(reference).create({
        userId,
        months,
        amount: priceFor(months),
        method: 'gcash_manual',
        status: 'pending',
        granted: false,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      if (isAlreadyExists(err)) throw new HttpError(409, 'This reference number was already used.');
      throw err;
    }

    const result = await approvePayment(reference);
    return Response.json({ success: true, reference, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

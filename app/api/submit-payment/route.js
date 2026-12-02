import { adminDb } from '@/lib/firebase-admin';
import { MAX_MONTHS, priceFor } from '@/lib/plans';
import { errorResponse, HttpError, isAlreadyExists } from '@/lib/payments';
import { notifyAdmins } from '@/lib/notify';

const REF_RE = /^[A-Z0-9]{8,30}$/;

// The app calls this after the user paid by GCash and typed the reference number.
// Body: { userId, months, amount, reference }
// It only creates a "pending" record. Nothing is activated until the owner approves it.
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const months = Number(body.months);
    const amount = Number(body.amount);
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';

    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');
    if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) throw new HttpError(400, 'Invalid plan');
    if (amount !== priceFor(months)) throw new HttpError(400, 'Amount does not match the plan');
    if (!REF_RE.test(reference)) throw new HttpError(400, 'Invalid reference number');

    // Stop spam: at most 5 pending submissions per user.
    const pending = await adminDb
      .collection('payments')
      .where('userId', '==', userId)
      .where('status', '==', 'pending')
      .limit(5)
      .get();
    if (pending.size >= 5) {
      throw new HttpError(429, 'Too many pending payments. Please wait for approval.');
    }

    try {
      await adminDb.collection('payments').doc(reference).create({
        userId,
        months,
        amount,
        method: 'gcash_manual',
        status: 'pending',
        granted: false,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      if (isAlreadyExists(err)) throw new HttpError(409, 'This reference number was already submitted.');
      throw err;
    }

    // Alert the owner's phone right away (sound + pop-up) so the GCash can be checked.
    await notifyAdmins(
      `May nag-avail! ₱${amount}`,
      `${months} buwan • Ref ${reference} • I-check sa GCash`
    );

    return Response.json({ success: true, reference, status: 'pending' });
  } catch (err) {
    return errorResponse(err);
  }
}

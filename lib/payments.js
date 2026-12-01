import { adminDb } from '@/lib/firebase-admin';
import { SUBSCRIPTION_DAYS } from '@/lib/plans';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function errorResponse(err) {
  if (err instanceof HttpError) {
    return Response.json({ error: err.message }, { status: err.status });
  }
  console.error(err);
  return Response.json({ error: 'Something went wrong' }, { status: 500 });
}

// Marks a payment as approved and extends the user's subscription.
// If the user still has time left, the new months are added on top of it.
export async function approvePayment(reference) {
  const payRef = adminDb.collection('payments').doc(reference);

  return adminDb.runTransaction(async (tx) => {
    const paySnap = await tx.get(payRef);
    if (!paySnap.exists) throw new HttpError(404, 'Payment not found');

    const pay = paySnap.data();
    if (pay.status === 'approved') throw new HttpError(409, 'This payment is already approved');

    const userRef = adminDb.collection('users').doc(pay.userId);
    const userSnap = await tx.get(userRef);

    const now = new Date();
    const current =
      userSnap.exists && userSnap.data().subscriptionExpiry
        ? new Date(userSnap.data().subscriptionExpiry)
        : now;
    const base = current > now ? current : now;
    const expiry = new Date(base.getTime() + pay.months * SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000);

    tx.set(userRef, { subscriptionExpiry: expiry.toISOString(), isPremium: true }, { merge: true });
    tx.update(payRef, {
      status: 'approved',
      granted: true,
      paidAt: now.toISOString(),
      approvedAt: now.toISOString(),
    });

    return { userId: pay.userId, subscriptionExpiry: expiry.toISOString() };
  });
}

export function isAlreadyExists(err) {
  return err && (err.code === 6 || /already exists/i.test(err.message || ''));
}

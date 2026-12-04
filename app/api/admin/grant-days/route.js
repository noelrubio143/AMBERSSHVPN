import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';

const MAX_DAYS = 3650;
const DAY_MS = 24 * 60 * 60 * 1000;

// Admin only. Manually give days to a user whose subscription broke / was lost.
// Body: { userId, days, mode?, note? }
//   mode "add" (default): days are added on top of the time the user still has (or from now if expired)
//   mode "set": the subscription becomes exactly <days> days from now (replaces whatever was there)
// Every grant is logged in the "manual_grants" collection for your records.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const days = Number(body.days);
    const mode = body.mode === 'set' ? 'set' : 'add';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';

    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');
    if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
      throw new HttpError(400, `Days must be 1 to ${MAX_DAYS}`);
    }

    const userRef = adminDb.collection('users').doc(userId);
    const logRef = adminDb.collection('manual_grants').doc();

    const result = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      const now = new Date();
      const prev = snap.exists && snap.data().subscriptionExpiry ? snap.data().subscriptionExpiry : null;
      const prevDate = prev ? new Date(prev) : null;

      const base =
        mode === 'set' ? now : prevDate && prevDate > now ? prevDate : now;
      const expiry = new Date(base.getTime() + days * DAY_MS);

      tx.set(userRef, { subscriptionExpiry: expiry.toISOString(), isPremium: true }, { merge: true });
      tx.set(logRef, {
        userId,
        days,
        mode,
        note,
        previousExpiry: prev,
        newExpiry: expiry.toISOString(),
        createdAt: now.toISOString(),
      });
      return { previousExpiry: prev, subscriptionExpiry: expiry.toISOString() };
    });

    return Response.json({ success: true, userId, days, mode, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

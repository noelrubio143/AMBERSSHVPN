import { adminDb } from '@/lib/firebase-admin';
import { errorResponse, HttpError } from '@/lib/payments';
import { CODE_RE } from '@/lib/referrals';
import { hit, clientIp, tooMany, LIMITS } from '@/lib/rate-limit';

// The NEW user types/pastes the invite code of a friend. Body: { userId, code }
// Only allowed for a user who never had a subscription and has no payment yet (so it can't be added after the fact),
// one inviter per user, never your own code. It only links them: the inviter is rewarded when this user's
// payment is APPROVED (see lib/payments.js).
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');
    if (!CODE_RE.test(code)) throw new HttpError(400, 'Invalid invite code');

    const ip = await hit('refRedIp', clientIp(req), LIMITS.acctIp);
    if (!ip.ok) return tooMany(ip.retryAfter);
    const u = await hit('refRedUser', userId, LIMITS.acctUser);
    if (!u.ok) return tooMany(u.retryAfter);

    const result = await adminDb.runTransaction(async (tx) => {
      const codeSnap = await tx.get(adminDb.collection('refCodes').doc(code));
      if (!codeSnap.exists) throw new HttpError(404, 'Invite code not found');
      const referrerId = codeSnap.data().userId;
      if (referrerId === userId) throw new HttpError(400, 'You cannot use your own code');

      const refRef = adminDb.collection('referrals').doc(userId);
      if ((await tx.get(refRef)).exists) throw new HttpError(409, 'You already used an invite code');

      const userSnap = await tx.get(adminDb.collection('users').doc(userId));
      if (userSnap.exists && userSnap.data().subscriptionExpiry) {
        throw new HttpError(403, 'Invite codes are only for new subscribers');
      }

      const anyPay = await adminDb.collection('payments').where('userId', '==', userId).limit(1).get();
      if (!anyPay.empty) throw new HttpError(403, 'Invite codes are only for new subscribers');

      tx.create(refRef, { referrerId, code, status: 'pending', createdAt: new Date().toISOString() });
      return { linked: true };
    });
    return Response.json({ success: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

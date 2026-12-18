import { adminDb } from '@/lib/firebase-admin';
import { errorResponse, HttpError } from '@/lib/payments';
import { ensureCode, REWARD_PER, REWARD_DAYS } from '@/lib/referrals';
import { hit, clientIp, tooMany, LIMITS } from '@/lib/rate-limit';

// Body: { userId }  ->  { code, invited, verified, goal, rewardDays, rewardsEarned, toNext, referredBy }
export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');

    const ip = await hit('refIp', clientIp(req), LIMITS.acctIp);
    if (!ip.ok) return tooMany(ip.retryAfter);
    const u = await hit('refUser', userId, LIMITS.acctUser);
    if (!u.ok) return tooMany(u.retryAfter);

    const stats = await ensureCode(userId);
    const invitedSnap = await adminDb.collection('referrals').where('referrerId', '==', userId).limit(500).get();
    const mine = await adminDb.collection('referrals').doc(userId).get();

    const verified = stats.verified || 0;
    return Response.json({
      code: stats.code,
      invited: invitedSnap.size,
      verified,
      goal: REWARD_PER,
      rewardDays: REWARD_DAYS,
      rewardsEarned: stats.rewarded || 0,
      toNext: REWARD_PER - (verified % REWARD_PER),
      referredBy: mine.exists ? mine.data().code : null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}

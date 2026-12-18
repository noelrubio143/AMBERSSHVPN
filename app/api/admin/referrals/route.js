import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse } from '@/lib/payments';
import { REWARD_PER, REWARD_DAYS } from '@/lib/referrals';

const LIMIT = 2000;

// Admin only: who invited whom. IDs only (no names, no payment details).
//   GET /api/admin/referrals            -> every inviter with the user IDs they invited
//   GET /api/admin/referrals?q=<userId> -> only the inviter with that ID (or who invited that ID)
// Reply: { goal, rewardDays, referrers: [{ userId, verified, rewarded, invited: [{ userId, status }] }] }
export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const q = (new URL(req.url).searchParams.get('q') || '').trim();
    const snap = await adminDb.collection('referrals').limit(LIMIT).get();

    const byReferrer = new Map();
    snap.docs.forEach((d) => {
      const r = d.data();
      if (!byReferrer.has(r.referrerId)) byReferrer.set(r.referrerId, []);
      byReferrer.get(r.referrerId).push({ userId: d.id, status: r.status || 'pending', at: r.verifiedAt || r.createdAt || '' });
    });

    let ids = [...byReferrer.keys()];
    if (q) {
      ids = ids.filter((id) => id === q || byReferrer.get(id).some((x) => x.userId === q));
    }

    const stats = ids.length ? await adminDb.getAll(...ids.map((id) => adminDb.collection('refStats').doc(id))) : [];
    const statOf = new Map(stats.map((s) => [s.id, s.exists ? s.data() : {}]));

    const referrers = ids
      .map((id) => {
        const st = statOf.get(id) || {};
        const invited = byReferrer.get(id).sort((a, b) => String(b.at).localeCompare(String(a.at)));
        return {
          userId: id,
          verified: st.verified || 0,
          rewarded: st.rewarded || 0,
          invited: invited.map(({ userId, status }) => ({ userId, status })),
        };
      })
      .sort((a, b) => b.verified - a.verified || b.invited.length - a.invited.length);

    return Response.json({ goal: REWARD_PER, rewardDays: REWARD_DAYS, referrers });
  } catch (err) {
    return errorResponse(err);
  }
}

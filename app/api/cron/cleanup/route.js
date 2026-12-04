import crypto from 'crypto';
import { errorResponse } from '@/lib/payments';
import { cleanupPayments } from '@/lib/cleanup';
import { cleanupRateLimits } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

// Called automatically by Vercel Cron (see vercel.json) once a day.
// Vercel sends  Authorization: Bearer <CRON_SECRET>  when the CRON_SECRET env var is set.
export async function GET(req) {
  const secret = process.env.CRON_SECRET || '';
  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  if (secret.length < 16 || !given || !crypto.timingSafeEqual(h(secret), h(given))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const payments = await cleanupPayments();
    const rateLimits = await cleanupRateLimits();
    return Response.json({ success: true, ...payments, rateLimits });
  } catch (err) {
    return errorResponse(err);
  }
}

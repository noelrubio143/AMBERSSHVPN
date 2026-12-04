import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse } from '@/lib/payments';
import { cleanupPayments } from '@/lib/cleanup';
import { cleanupRateLimits } from '@/lib/rate-limit';

// Admin only. Runs the auto-clean now (the app calls this every time the Payments tab loads).
// Also clears expired rate-limit counters, so they don't pile up between the daily cron runs.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const payments = await cleanupPayments();
    const rateLimits = await cleanupRateLimits().catch(() => 0);
    return Response.json({ success: true, ...payments, rateLimits });
  } catch (err) {
    return errorResponse(err);
  }
}

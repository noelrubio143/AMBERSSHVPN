import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse } from '@/lib/payments';
import { cleanupPayments } from '@/lib/cleanup';

// Admin only. Runs the auto-clean now (the app calls this every time the Payments tab loads).
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    return Response.json({ success: true, ...(await cleanupPayments()) });
  } catch (err) {
    return errorResponse(err);
  }
}

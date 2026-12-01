import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { approvePayment, errorResponse, HttpError } from '@/lib/payments';

// Admin only. Body: { reference }
// Call this AFTER you saw the money arrive in GCash with the same reference and amount.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const reference = typeof body.reference === 'string' ? body.reference.trim().toUpperCase() : '';
    if (!reference) throw new HttpError(400, 'Missing reference');
    const result = await approvePayment(reference);
    return Response.json({ success: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

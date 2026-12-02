import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';

// Admin only. Body: { token }
// The AMBERMANAGER app sends its Firebase push token here so the server knows
// which phone to alert when a customer submits a payment.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    if (token.length < 50 || token.length > 1000 || !/^[A-Za-z0-9:_\-.]+$/.test(token)) {
      throw new HttpError(400, 'Invalid token');
    }
    await adminDb
      .collection('adminDevices')
      .doc(token)
      .set({ token, updatedAt: new Date().toISOString() }, { merge: true });
    return Response.json({ success: true });
  } catch (err) {
    return errorResponse(err);
  }
}

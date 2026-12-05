import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse, HttpError } from '@/lib/payments';

// Admin only. Body: { userId }
// Removes the device key bound to this user, so the next request from the (new) phone binds again.
// Use when a customer moved to a new phone / reinstalled and the panel says the device does not match.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
    if (userId.length < 8 || userId.length > 100) throw new HttpError(400, 'Invalid user ID');

    const ref = adminDb.collection('users').doc(userId);
    const snap = await ref.get();
    if (!snap.exists) throw new HttpError(404, 'User not found');

    await ref.update({ devicePub: FieldValue.delete(), deviceBoundAt: FieldValue.delete() });
    return Response.json({ success: true, userId });
  } catch (err) {
    return errorResponse(err);
  }
}

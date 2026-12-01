import { adminDb } from '@/lib/firebase-admin';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { errorResponse } from '@/lib/payments';

// Admin only: list of payments waiting for approval, newest first.
export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const snap = await adminDb.collection('payments').where('status', '==', 'pending').limit(200).get();
    const payments = snap.docs
      .map((d) => ({ reference: d.id, ...d.data() }))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return Response.json({ payments });
  } catch (err) {
    return errorResponse(err);
  }
}

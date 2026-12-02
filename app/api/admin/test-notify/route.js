import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { notifyAdmins } from '@/lib/notify';
import { errorResponse } from '@/lib/payments';

// Admin only. Sends a test alert to the registered admin phone(s).
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const result = await notifyAdmins('Test alert', 'Gumagana ang notification. May nag-avail alert ay ganito.');
    return Response.json({ success: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}

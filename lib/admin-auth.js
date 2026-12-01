import crypto from 'crypto';

// Admin routes need the header  x-admin-key: <ADMIN_SECRET>
// ADMIN_SECRET is an environment variable set in Vercel (use 24+ random characters).
export function isAdmin(req) {
  const secret = process.env.ADMIN_SECRET || '';
  const given = req.headers.get('x-admin-key') || '';
  if (secret.length < 16 || !given) return false;
  const a = crypto.createHash('sha256').update(secret).digest();
  const b = crypto.createHash('sha256').update(given).digest();
  return crypto.timingSafeEqual(a, b);
}

export function unauthorized() {
  return Response.json({ error: 'Unauthorized' }, { status: 401 });
}

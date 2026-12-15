import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { FILE_ID_RE, registerKey, revokeKey, resetDevices, keyStatus } from '@/lib/rr-keys';

export const dynamic = 'force-dynamic';

// Admin only (header x-admin-key).
// POST { fileId, key(base64, 32 bytes), expiryMs?, maxDevices? }   -> nire-register ang key ng bagong .rr
// POST { fileId, action: "revoke" | "reset-devices" }              -> i-revoke ang file / i-reset ang listahan ng device
// GET  ?fileId=<32 hex>                                            -> status (walang key)
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json().catch(() => ({}));
    const fileId = String(body.fileId || '').toLowerCase();
    if (!FILE_ID_RE.test(fileId)) return Response.json({ error: 'Bad fileId' }, { status: 400 });

    if (body.action === 'revoke') {
      return revokeKey(fileId) ? Response.json({ success: true }) : Response.json({ error: 'Not found' }, { status: 404 });
    }
    if (body.action === 'reset-devices') {
      return resetDevices(fileId) ? Response.json({ success: true }) : Response.json({ error: 'Not found' }, { status: 404 });
    }
    const { maxDevices } = registerKey({
      fileId,
      keyB64: body.key,
      expiryMs: body.expiryMs,
      maxDevices: body.maxDevices,
    });
    return Response.json({ success: true, fileId, maxDevices });
  } catch (err) {
    console.error('admin rr-key error:', err);
    return Response.json({ error: 'Bad request' }, { status: 400 });
  }
}

export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  const fileId = (new URL(req.url).searchParams.get('fileId') || '').toLowerCase();
  if (!FILE_ID_RE.test(fileId)) return Response.json({ error: 'Bad fileId' }, { status: 400 });
  const st = keyStatus(fileId);
  return st ? Response.json(st) : Response.json({ error: 'Not found' }, { status: 404 });
}

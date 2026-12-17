import fs from 'fs';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { ensureDirs, safeName, filePath, sha256File, writeMeta, deleteMeta, MAX_FILE_BYTES } from '@/lib/patch-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Admin only. Chunked + resumable upload (Cloudflare Tunnel limits one request to ~100 MB, so the
// Manager sends the file in small pieces):
//   PUT /api/admin/patch/upload?name=geoip.dat&offset=0&total=19768301     (body = the bytes of this piece)
//   GET /api/admin/patch/upload?name=geoip.dat   -> {received: <bytes already on the server>}
// A piece is only accepted when offset == bytes already received, so a retry can never corrupt the file.
export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  const name = safeName(new URL(req.url).searchParams.get('name'));
  if (!name) return Response.json({ error: 'Bad file name' }, { status: 400 });
  const part = filePath(name) + '.part';
  return Response.json({ received: fs.existsSync(part) ? fs.statSync(part).size : 0 });
}

export async function PUT(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    ensureDirs();
    const q = new URL(req.url).searchParams;
    const name = safeName(q.get('name'));
    const offset = parseInt(q.get('offset') || '0', 10);
    const total = parseInt(q.get('total') || '0', 10);
    if (!name) return Response.json({ error: 'Bad file name' }, { status: 400 });
    if (!(total > 0) || total > MAX_FILE_BYTES || !(offset >= 0)) return Response.json({ error: 'Bad size' }, { status: 400 });

    const part = filePath(name) + '.part';
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    if (offset === 0 && have > 0) fs.unlinkSync(part); // a new upload of the same name starts clean
    const now = offset === 0 ? 0 : have;
    if (offset !== now) return Response.json({ error: 'Offset mismatch', received: now }, { status: 409 });

    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length === 0 || now + buf.length > total) return Response.json({ error: 'Bad chunk', received: now }, { status: 400 });
    fs.appendFileSync(part, buf);

    const received = now + buf.length;
    if (received < total) return Response.json({ done: false, received });

    // Last piece: publish the finished file under its real name.
    const finalPath = filePath(name);
    fs.renameSync(part, finalPath);
    const sha256 = await sha256File(finalPath);
    deleteMeta(name); // a re-upload replaces the file, so the old version info no longer applies
    const vc = parseInt(q.get('versionCode') || '0', 10);
    if (name.toLowerCase().endsWith('.apk') && vc > 0) writeMeta(name, vc, String(q.get('versionName') || '').slice(0, 40));
    return Response.json({ done: true, received, name, size: received, sha256 });
  } catch (err) {
    console.error('patch upload error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

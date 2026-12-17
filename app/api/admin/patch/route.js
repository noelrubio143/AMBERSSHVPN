import fs from 'fs';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { safeName, filePath, listStored, readManifest, writeManifest, deleteMeta } from '@/lib/patch-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Admin only: everything uploaded + what is currently published.
export async function GET(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    return Response.json({ stored: await listStored(), manifest: readManifest() });
  } catch (err) {
    console.error('patch list error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

// Admin only: DELETE /api/admin/patch?name=geoip.dat  (also removes it from the published manifest)
export async function DELETE(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const name = safeName(new URL(req.url).searchParams.get('name'));
    if (!name) return Response.json({ error: 'Bad file name' }, { status: 400 });
    try { fs.unlinkSync(filePath(name)); } catch {}
    try { fs.unlinkSync(filePath(name) + '.part'); } catch {}
    deleteMeta(name);
    const m = readManifest();
    if (m.patchVersion > 0 && ((m.files || []).some((f) => f.name === name) || (m.apk && m.apk.name === name))) {
      m.files = (m.files || []).filter((f) => f.name !== name);
      if (m.apk && m.apk.name === name) m.apk = null;
      m.patchVersion += 1;
      m.publishedAt = new Date().toISOString();
      writeManifest(m);
    }
    return Response.json({ ok: true });
  } catch (err) {
    console.error('patch delete error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

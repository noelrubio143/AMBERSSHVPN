import fs from 'fs';
import { isAdmin, unauthorized } from '@/lib/admin-auth';
import { safeName, filePath, sha256File, readManifest, writeManifest, readMeta, writeMeta } from '@/lib/patch-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// Admin only. Makes the uploaded files visible to the apps.
// POST { notes, files: ["geoip.dat", ...], apk: { name, versionCode, versionName } | null }
// The patchVersion goes up by 1 every time, so the app knows there is something new.
export async function POST(req) {
  if (!isAdmin(req)) return unauthorized();
  try {
    const body = await req.json();
    const files = [];
    for (const raw of Array.isArray(body.files) ? body.files : []) {
      const name = safeName(raw);
      if (!name || name.toLowerCase().endsWith('.apk') || !fs.existsSync(filePath(name))) {
        return Response.json({ error: `File not uploaded: ${raw}` }, { status: 400 });
      }
      files.push({ name, size: fs.statSync(filePath(name)).size, sha256: await sha256File(filePath(name)) });
    }

    let apk = null;
    if (body.apk && body.apk.name) {
      const name = safeName(body.apk.name);
      let versionCode = parseInt(body.apk.versionCode, 10);
      let versionName = String(body.apk.versionName || '');
      if (!(versionCode > 0)) {
        const meta = readMeta(name); // version saved at upload time
        if (meta) { versionCode = meta.versionCode; versionName = meta.versionName; }
      }
      if (!name || !name.toLowerCase().endsWith('.apk') || !fs.existsSync(filePath(name))) {
        return Response.json({ error: `APK not uploaded: ${body.apk.name}` }, { status: 400 });
      }
      if (!(versionCode > 0)) versionCode = 0; // optional: the app tells updates apart by the APK file, not by a number
      if (versionCode > 0 && !readMeta(name)) writeMeta(name, versionCode, versionName.slice(0, 40));
      apk = {
        name,
        versionCode,
        versionName: versionName.slice(0, 40),
        size: fs.statSync(filePath(name)).size,
        sha256: await sha256File(filePath(name)),
      };
    }

    const prev = readManifest();
    if (apk) {
      // addedAt only moves when the APK file itself is new, so re-publishing resource files never re-offers the same APK.
      apk.addedAt = prev.apk && prev.apk.sha256 === apk.sha256 && prev.apk.addedAt ? prev.apk.addedAt : Date.now();
    }
    const manifest = {
      patchVersion: (prev.patchVersion || 0) + 1,
      notes: String(body.notes || '').slice(0, 600),
      publishedAt: new Date().toISOString(),
      files,
      apk,
    };
    writeManifest(manifest);
    return Response.json({ ok: true, manifest });
  } catch (err) {
    console.error('patch publish error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

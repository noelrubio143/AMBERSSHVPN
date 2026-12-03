import crypto from 'crypto';
import { readRepoFile } from '@/lib/github-file';

export const dynamic = 'force-dynamic';

// GET /api/update  -> update.json (versionCode, versionName, apkUrl, sha256). Public, no secrets inside.
export async function GET(req) {
  try {
    const r = await readRepoFile('update.json');
    if (r.status !== 200) return Response.json({ error: 'Unavailable' }, { status: 502 });

    const etag = `"upd-${crypto.createHash('sha256').update(r.body).digest('hex').slice(0, 32)}"`;
    const given = (req.headers.get('if-none-match') || '').replace(/^W\//, '');
    if (given === etag) return new Response(null, { status: 304, headers: { ETag: etag } });

    return new Response(r.body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': 'no-cache' },
    });
  } catch (err) {
    console.error('update error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

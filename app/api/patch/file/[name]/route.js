import fs from 'fs';
import { Readable } from 'stream';
import { safeName, filePath, readManifest } from '@/lib/patch-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET /api/patch/file/<name>  -> a PUBLISHED file, with Range support so the app can resume a download.
export async function GET(req, { params }) {
  try {
    const name = safeName(params.name);
    if (!name) return Response.json({ error: 'Not found' }, { status: 404 });

    // Only files that are in the published manifest can be downloaded.
    const m = readManifest();
    const listed = (m.files || []).some((f) => f.name === name) || (m.apk && m.apk.name === name);
    if (!listed || !fs.existsSync(filePath(name))) return Response.json({ error: 'Not found' }, { status: 404 });

    const size = fs.statSync(filePath(name)).size;
    const range = req.headers.get('range');
    let start = 0;
    let end = size - 1;
    let status = 200;
    const headers = {
      'Content-Type': 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
    };

    if (range) {
      const mt = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!mt || (mt[1] === '' && mt[2] === '')) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      if (mt[1] === '') {
        start = Math.max(0, size - parseInt(mt[2], 10));
      } else {
        start = parseInt(mt[1], 10);
        if (mt[2] !== '') end = Math.min(end, parseInt(mt[2], 10));
      }
      if (start >= size || start > end) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }

    headers['Content-Length'] = String(end - start + 1);
    const stream = fs.createReadStream(filePath(name), { start, end });
    return new Response(Readable.toWeb(stream), { status, headers });
  } catch (err) {
    console.error('patch file error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

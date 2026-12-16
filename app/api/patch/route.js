import crypto from 'crypto';
import { readManifest } from '@/lib/patch-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

// GET /api/patch -> the published update manifest (public, no secrets inside).
export async function GET(req) {
  try {
    const body = JSON.stringify(readManifest());
    const etag = `"patch-${crypto.createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
    const given = (req.headers.get('if-none-match') || '').replace(/^W\//, '');
    if (given === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
    return new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ETag: etag, 'Cache-Control': 'no-cache' },
    });
  } catch (err) {
    console.error('patch manifest error:', err);
    return Response.json({ error: 'Something went wrong' }, { status: 500 });
  }
}

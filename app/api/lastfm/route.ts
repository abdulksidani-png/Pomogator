// What a Last.fm user is listening to, for the music card and friends. The API key stays on the server.
// Answers are cached for 3 seconds per username (no stale copies, so a new song shows quickly), and many people
// looking at one person within that time cost one Last.fm call.
import { LASTFM_USER } from '@/lib/lastfm-core';
import { lastfmConfigured, lastfmNowPlaying } from '@/lib/lastfm-server';

export const dynamic = 'force-dynamic';

/** Only these short reasons go to the browser (never Last.fm's own text). */
const SAFE_WHY = /^lastfm (error \d{1,3}|http \d{3}|timeout|unreachable)$/;

const json = (body: unknown, status = 200, cacheSecs = 0) =>
  Response.json(body, { status, headers: cacheSecs ? { 'Cache-Control': `public, s-maxage=${cacheSecs}` } : {} });

export async function GET(req: Request) {
  if (!lastfmConfigured()) return json({ code: 'not_configured' }, 503);
  const user = (new URL(req.url).searchParams.get('user') || '').trim();
  if (!LASTFM_USER.test(user)) return json({ code: 'bad_request' }, 400);
  try {
    const r = await lastfmNowPlaying(user);
    if (r.ok) return json({ playback: r.playback }, 200, 3);
    if (r.code === 'upstream_error' || r.code === 'bad_key' || r.code === 'pro_required') console.error('Last.fm lookup failed:', r.code, r.why, 'detail' in r ? r.detail : '');
    return json({ code: r.code, ...(SAFE_WHY.test(r.why ?? '') ? { why: r.why } : {}), ...('detail' in r && r.detail ? { detail: r.detail } : {}) }, r.status, r.status === 404 ? 60 : 0);
  } catch (e) {
    console.error('Last.fm lookup threw:', e);
    return json({ code: 'upstream_error', why: 'lastfm unreachable' }, 502);
  }
}

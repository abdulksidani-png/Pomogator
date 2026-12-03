/** Server only: Last.fm lookups with LASTFM_API_KEY, which never reaches the browser. */
import { lastfmError, toLastfmPlayback } from './lastfm-core';

const BASE = () => (process.env.LASTFM_BASE_URL || 'https://ws.audioscrobbler.com').replace(/\/$/, '');
const KEY = () => (process.env.LASTFM_API_KEY || '').trim();
export const lastfmConfigured = () => !!KEY();

/** Last.fm's "try again" errors: 8 operation failed, 11 service offline, 16 temporarily unavailable. */
const TRANSIENT = new Set([8, 11, 16]);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * What a Last.fm user is playing now (or played last). A hiccup on Last.fm's side (a 5xx, an error that says "try
 * again", a silent server) is asked once more after a moment. Failures carry `why` (for example "lastfm error 8"
 * or "lastfm http 503") so the reason is visible in the browser and the server log instead of a bare "couldn't reach".
 */
export async function lastfmNowPlaying(user: string) {
  const q = new URLSearchParams({ method: 'user.getrecenttracks', user, api_key: KEY(), format: 'json', limit: '1' });
  let why = 'lastfm unreachable';
  for (let attempt = 0; attempt < 2; attempt++) {
    let r: Response;
    try {
      r = await fetch(`${BASE()}/2.0/?${q}`, { headers: { 'User-Agent': 'PomoGator/1.0' }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
    } catch (e) {
      why = (e as { name?: string })?.name === 'TimeoutError' ? 'lastfm timeout' : 'lastfm unreachable';
      if (attempt === 0) { await pause(400); continue; }
      break;
    }
    const body = (await r.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
    if (r.ok && !body?.error) return { ok: true as const, playback: toLastfmPlayback(body) };
    const n = Number(body?.error);
    why = body?.error ? `lastfm error ${n}` : `lastfm http ${r.status}`;
    // Not JSON at all, or a server error: Last.fm itself is having a moment.
    const transient = body?.error ? TRANSIENT.has(n) : r.status >= 500 || !body;
    if (transient && attempt === 0) { await pause(400); continue; }
    // Last.fm's own sentence for the error (public wording, like "Invalid API key"), cleaned up, so a code that isn't
    // in the usual list can still be read.
    const detail = typeof body?.message === 'string' ? body.message.replace(/[^\w .,'()\-:;!?/]/g, '').trim().slice(0, 120) : '';
    return { ok: false as const, ...lastfmError(body?.error), why, ...(detail ? { detail } : {}) };
  }
  return { ok: false as const, code: 'upstream_error', status: 502, why };
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastfmNowPlaying } from '@/lib/lastfm-server';

const ok = { recenttracks: { track: { name: 'Song', artist: { '#text': 'Band' }, album: { '#text': 'LP' }, url: 'https://www.last.fm/x', image: [], '@attr': { nowplaying: 'true' } } } };
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

beforeEach(() => { vi.stubEnv('LASTFM_API_KEY', 'test-key'); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

/** Run a lookup to the end, letting the retry pause pass. */
async function run(fetchMock: ReturnType<typeof vi.fn>) {
  vi.stubGlobal('fetch', fetchMock);
  const p = lastfmNowPlaying('someone');
  await vi.runAllTimersAsync();
  return p;
}

describe('Last.fm lookups', () => {
  it('returns what is playing', async () => {
    const f = vi.fn().mockImplementation(() => reply(ok));
    const r = await run(f);
    expect(r).toMatchObject({ ok: true, playback: { title: 'Song', isPlaying: true } });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('asks again once when Last.fm has a hiccup, and then succeeds', async () => {
    const f = vi.fn().mockImplementationOnce(() => reply('<html>Service Unavailable</html>', 503)).mockImplementation(() => reply(ok));
    expect((await run(f)).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
    const g = vi.fn().mockImplementationOnce(() => reply({ error: 8, message: 'Operation failed' }, 200)).mockImplementation(() => reply(ok));
    expect((await run(g)).ok).toBe(true);
  });

  it('says why when it keeps failing', async () => {
    const down = vi.fn().mockImplementation(() => reply('<html>Bad gateway</html>', 502));
    expect(await run(down)).toMatchObject({ ok: false, code: 'upstream_error', why: 'lastfm http 502' });
    expect(down).toHaveBeenCalledTimes(2);
    const busy = vi.fn().mockImplementation(() => reply({ error: 11, message: 'Service offline' }, 200));
    expect(await run(busy)).toMatchObject({ ok: false, code: 'upstream_error', why: 'lastfm error 11', detail: 'Service offline' });
    const odd = vi.fn().mockImplementation(() => reply({ error: 33, message: '<b>Odd</b> one: see https://x.y/?a=1&b=2' }, 403));
    expect(await run(odd)).toMatchObject({ ok: false, code: 'upstream_error', why: 'lastfm error 33', detail: 'bOdd/b one: see https://x.y/?a1b2' });
    expect(odd).toHaveBeenCalledTimes(1);
    const gone = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    expect(await run(gone)).toMatchObject({ ok: false, code: 'upstream_error', why: 'lastfm unreachable' });
    expect(gone).toHaveBeenCalledTimes(2);
  });

  it('does not retry what retrying cannot fix', async () => {
    const key = vi.fn().mockImplementation(() => reply({ error: 10, message: 'Invalid API key' }, 403));
    expect(await run(key)).toMatchObject({ ok: false, code: 'bad_key', why: 'lastfm error 10' });
    expect(key).toHaveBeenCalledTimes(1);
    const nobody = vi.fn().mockImplementation(() => reply({ error: 6, message: 'User not found' }, 404));
    expect(await run(nobody)).toMatchObject({ ok: false, code: 'no_user', status: 404 });
    expect(nobody).toHaveBeenCalledTimes(1);
    const priv = vi.fn().mockImplementation(() => reply({ error: 17, message: 'Login required' }, 403));
    expect(await run(priv)).toMatchObject({ ok: false, code: 'private' });
    const slow = vi.fn().mockImplementation(() => reply({ error: 29, message: 'Rate limit exceeded' }, 429));
    expect(await run(slow)).toMatchObject({ ok: false, code: 'rate_limited' });
    expect(slow).toHaveBeenCalledTimes(1);
  });
});

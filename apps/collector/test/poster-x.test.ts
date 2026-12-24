import { describe, expect, it } from 'vitest';
import { parseConfig } from '@x-auto/shared';
import { dripOnce, localParts } from '../src/poster.js';
import { QueueStore } from '../src/queue/store.js';
import { HttpXClient, XApiError, type XClient } from '../src/x/client.js';
import { challengeFor, buildAuthUrl, refreshTokens, type Tokens } from '../src/x/oauth.js';
import type { TokenStore } from '../src/x/tokens.js';
import { draft } from './helpers.js';

// 12:00 IST (inside the 09:00-21:00 window) = 06:30 UTC
const noon = new Date('2026-12-16T06:30:00Z');
const hoursAfter = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

function cfg(over: { max_per_day?: number; every?: number } = {}) {
  const c = parseConfig({ niche: 't', schedule: { drip_every_hours: over.every ?? 3 }, posting: { max_per_day: over.max_per_day ?? 14 } });
  return { schedule: c.schedule, posting: c.posting };
}

function fakeX(behaviour: (n: number) => { id: string } | XApiError = (n) => ({ id: `t${n}` })) {
  const posted: string[] = [];
  let n = 0;
  const x: XClient = {
    async postTweet(text) {
      const r = behaviour(++n);
      if (r instanceof XApiError) throw r;
      posted.push(text);
      return r;
    },
  };
  return { x, posted };
}

function approvedQueue(count = 1, at = noon) {
  const q = new QueueStore(':memory:');
  for (let i = 1; i <= count; i++) {
    const id = q.enqueue(draft(String(i), { score: 1 / i }), '2026-12-18T00:00:00Z', at) as number;
    q.approve(id, at);
  }
  return q;
}

describe('dripOnce', () => {
  it('posts an approved item and records it', async () => {
    const q = approvedQueue();
    const { x, posted } = fakeX();
    const notes: string[] = [];
    const r = await dripOnce({ queue: q, x, cfg: cfg(), now: noon, notify: async (t) => void notes.push(t) });
    expect(r).toMatchObject({ action: 'posted', id: 1, tweetId: 't1' });
    expect(posted).toHaveLength(1);
    expect(q.get(1)?.status).toBe('posted');
    expect(notes[0]).toContain('https://x.com/i/status/t1');
  });

  it('on depleted X credits pauses posting and preserves the approved draft', async () => {
    const q = approvedQueue();
    const { x } = fakeX(() => new XApiError(402, 'X API 402: credits depleted', false));
    const notes: string[] = [];
    const result = await dripOnce({ queue: q, x, cfg: cfg(), now: noon, notify: async (t) => void notes.push(t) });
    expect(result).toEqual({ action: 'skipped', reason: 'credits_depleted' });
    expect(q.get(1)?.status).toBe('approved');
    expect(q.getKv('paused')).toBe('1');
    expect(notes[0]).toContain('credits are depleted');
  });

  it('NEVER posts anything that was not approved', async () => {
    const q = new QueueStore(':memory:');
    q.enqueue(draft('1'), '2026-12-18T00:00:00Z', noon); // pending_approval
    const rej = q.enqueue(draft('2'), '2026-12-18T00:00:00Z', noon) as number;
    q.reject(rej);
    const { x, posted } = fakeX();
    const r = await dripOnce({ queue: q, x, cfg: cfg(), now: noon });
    expect(r).toEqual({ action: 'skipped', reason: 'nothing_approved' });
    expect(posted).toHaveLength(0);
  });

  it('respects the posting window (IST)', async () => {
    const q = approvedQueue();
    const { x, posted } = fakeX();
    const night = new Date('2026-12-16T18:00:00Z'); // 23:30 IST
    expect(localParts(night, 'Asia/Kolkata').minutes).toBe(23 * 60 + 30);
    expect(await dripOnce({ queue: q, x, cfg: cfg(), now: night })).toEqual({ action: 'skipped', reason: 'outside_window' });
    expect(posted).toHaveLength(0);
  });

  it('waits drip_every_hours between posts, then posts the next one', async () => {
    const q = approvedQueue(2);
    const { x, posted } = fakeX();
    await dripOnce({ queue: q, x, cfg: cfg(), now: noon });
    expect(await dripOnce({ queue: q, x, cfg: cfg(), now: hoursAfter(noon, 1) })).toEqual({ action: 'skipped', reason: 'interval' });
    expect((await dripOnce({ queue: q, x, cfg: cfg(), now: hoursAfter(noon, 3.1) })).action).toBe('posted');
    expect(posted).toHaveLength(2);
  });

  it('enforces the daily cap', async () => {
    const q = approvedQueue(2);
    const { x } = fakeX();
    const c = cfg({ max_per_day: 1, every: 1 });
    await dripOnce({ queue: q, x, cfg: c, now: noon });
    expect(await dripOnce({ queue: q, x, cfg: c, now: hoursAfter(noon, 2) })).toEqual({ action: 'skipped', reason: 'daily_cap' });
  });

  it('does nothing while paused', async () => {
    const q = approvedQueue();
    q.setKv('paused', '1');
    const { x, posted } = fakeX();
    expect(await dripOnce({ queue: q, x, cfg: cfg(), now: noon })).toEqual({ action: 'skipped', reason: 'paused' });
    expect(posted).toHaveLength(0);
  });

  it('on 429 backs off and keeps the item approved', async () => {
    const q = approvedQueue();
    const { x } = fakeX(() => new XApiError(429, 'slow down', true));
    expect(await dripOnce({ queue: q, x, cfg: cfg(), now: noon })).toEqual({ action: 'skipped', reason: 'backoff' });
    expect(q.get(1)?.status).toBe('approved');
    expect(await dripOnce({ queue: q, x, cfg: cfg(), now: new Date(noon.getTime() + 60_000) })).toEqual({ action: 'skipped', reason: 'backoff' });
  });

  it('marks a permanent failure and tells the owner', async () => {
    const q = approvedQueue();
    const { x } = fakeX(() => new XApiError(403, 'duplicate content', false));
    const notes: string[] = [];
    const r = await dripOnce({ queue: q, x, cfg: cfg(), now: noon, notify: async (t) => void notes.push(t) });
    expect(r.action).toBe('failed');
    expect(q.get(1)?.status).toBe('failed');
    expect(notes[0]).toContain('failed');
  });

  it('retries a transient error up to 3 times, then fails', async () => {
    const q = approvedQueue();
    const { x } = fakeX(() => new XApiError(503, 'unavailable', true));
    const c = cfg();
    expect((await dripOnce({ queue: q, x, cfg: c, now: noon })).action).toBe('skipped');
    expect((await dripOnce({ queue: q, x, cfg: c, now: noon })).action).toBe('skipped');
    expect((await dripOnce({ queue: q, x, cfg: c, now: noon })).action).toBe('failed');
  });

  it('refuses an over-long tweet', async () => {
    const q = new QueueStore(':memory:');
    const id = q.enqueue(draft('1', { text: 'x'.repeat(100) }), '2026-12-18T00:00:00Z', noon) as number;
    q.approve(id, noon);
    (q as unknown as { db: { prepare: (s: string) => { run: (...a: unknown[]) => void } } }).db.prepare('UPDATE queue SET text = ? WHERE id = ?').run('y'.repeat(300), id);
    const { x, posted } = fakeX();
    expect((await dripOnce({ queue: q, x, cfg: cfg(), now: noon })).action).toBe('failed');
    expect(posted).toHaveLength(0);
  });
});

describe('OAuth + HttpXClient', () => {
  it('PKCE challenge matches the RFC 7636 test vector', () => {
    expect(challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('builds the authorize URL with the needed scopes', () => {
    const u = new URL(buildAuthUrl({ clientId: 'cid', redirectUri: 'http://127.0.0.1:8123/callback', state: 's', challenge: 'c' }));
    expect(u.searchParams.get('scope')).toBe('tweet.read tweet.write users.read offline.access');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  });

  function memStore(t: Tokens | null) {
    let cur = t;
    const store: TokenStore = { load: async () => cur, save: async (n) => { cur = n; } };
    return { store, get: () => cur };
  }
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });

  it('refreshes an expiring token, saves the rotated refresh token, then posts', async () => {
    const m = memStore({ accessToken: 'old', refreshToken: 'r1', expiresAt: 1000 });
    const calls: string[] = [];
    const f = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      calls.push(String(url));
      if (String(url).includes('oauth2/token')) return json({ access_token: 'new', refresh_token: 'r2', expires_in: 7200 });
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer new');
      return json({ data: { id: '999' } }, 201);
    }) as typeof fetch;
    const c = new HttpXClient({ clientId: 'cid', store: m.store, fetch: f, now: () => 5000 });
    expect(await c.postTweet('hello')).toEqual({ id: '999' });
    expect(m.get()?.refreshToken).toBe('r2');
    expect(calls).toHaveLength(2);
  });

  it('on 401 refreshes once and retries', async () => {
    const m = memStore({ accessToken: 'a', refreshToken: 'r1', expiresAt: Date.now() + 3_600_000 });
    let posts = 0;
    const f = (async (url: Parameters<typeof fetch>[0]) => {
      if (String(url).includes('oauth2/token')) return json({ access_token: 'b', refresh_token: 'r2', expires_in: 7200 });
      return ++posts === 1 ? json({}, 401) : json({ data: { id: '5' } }, 201);
    }) as typeof fetch;
    const c = new HttpXClient({ clientId: 'cid', store: m.store, fetch: f });
    expect((await c.postTweet('x')).id).toBe('5');
  });

  it('classifies errors: 429 and 5xx retryable, 403 not', async () => {
    const m = memStore({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3_600_000 });
    for (const [status, retryable] of [[429, true], [503, true], [403, false]] as const) {
      const c = new HttpXClient({ clientId: 'c', store: m.store, fetch: (async () => json({ detail: 'x' }, status)) as typeof fetch });
      await expect(c.postTweet('x')).rejects.toMatchObject({ status, retryable });
    }
  });

  it('fails clearly when never logged in', async () => {
    const c = new HttpXClient({ clientId: 'c', store: memStore(null).store });
    await expect(c.postTweet('x')).rejects.toThrow(/x-auth/);
  });

  it('refresh keeps the old refresh token if X does not return a new one', async () => {
    const f = (async () => json({ access_token: 'n', expires_in: 10 })) as typeof fetch;
    expect((await refreshTokens('keep', { clientId: 'c', fetch: f })).refreshToken).toBe('keep');
  });
});

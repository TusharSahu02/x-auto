import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSearchQuery,
  fetchXSearch,
  AgentReachAuthError,
  AgentReachError,
  fetchXProfiles,
  parseTweets,
  type RunCli,
} from '../src/sources/agentReach.js';

// Real output captured from `agent-reach twitter tweets arpit_bhayani --limit 5` (agent-reach 1.6.2)
const fixture = readFileSync(resolve(__dirname, 'fixtures/x-tweets.json'), 'utf8');
const noSleep = async () => {};

describe('parseTweets (real fixture)', () => {
  it('maps real CLI output to RawPost', () => {
    const posts = parseTweets(fixture);
    expect(posts).toHaveLength(5);
    expect(posts[0]).toMatchObject({
      platform: 'x',
      sourceId: '2132825106673959215',
      authorHandle: 'arpit_bhayani',
      isRepost: false,
      isReply: false,
    });
    expect(posts[0]?.metrics).toEqual({ likes: 442, reposts: 13, replies: 35 });
    expect(posts[0]?.createdAt).toBe('2026-12-15T13:08:26.000Z');
  });
});

describe('parseTweets (edge cases)', () => {
  const env = (o: object) => JSON.stringify({ schema_version: 1, items: [], ...o });
  const item = (over: object = {}) => ({
    raw: { id: '1', author: 'a', text: 'hi', likes: 1, retweets: 0, replies: 0, is_retweet: false, created_at: 'Tue Dec 15 13:08:26 +0000 2026', url: 'https://x.com/a/status/1', media_urls: [], ...over },
  });

  it('drops malformed items but keeps good ones', () => {
    const posts = parseTweets(env({ ok: true, items: [item(), { nope: true }, item({ id: '2', created_at: 'garbage' })] }));
    expect(posts.map((p) => p.sourceId)).toEqual(['1']);
  });

  it('flags replies and retweets', () => {
    const posts = parseTweets(env({ ok: true, items: [item({ text: '@bob thanks' }), item({ id: '2', is_retweet: true })] }));
    expect(posts[0]?.isReply).toBe(true);
    expect(posts[1]?.isRepost).toBe(true);
  });

  it('raises AgentReachAuthError when login is needed', () => {
    const out = env({ ok: false, error: { code: 'AUTH_REQUIRED', message: 'Please log in to X', hint: 'agent-reach login twitter' } });
    expect(() => parseTweets(out)).toThrow(AgentReachAuthError);
  });

  it('raises AgentReachError (not auth) for other failures', () => {
    const out = env({ ok: false, error: { code: 'UPSTREAM_BROKEN', message: 'OpenCLI requires Node.js >= 20' } });
    expect(() => parseTweets(out)).toThrow(AgentReachError);
    expect(() => parseTweets(out)).not.toThrow(AgentReachAuthError);
  });

  it('rejects non-JSON output', () => {
    expect(() => parseTweets('Traceback...')).toThrow(/not valid JSON/);
  });
});

describe('fetchXProfiles', () => {
  it('fetches each profile, passing handle and limit as separate args', async () => {
    const calls: string[][] = [];
    const run: RunCli = async (args) => { calls.push(args); return fixture; };
    const res = await fetchXProfiles(['https://x.com/arpit_bhayani', 'https://x.com/another'], { run, sleep: noSleep, limit: 7 });
    expect(calls[0]).toEqual(['twitter', 'tweets', 'arpit_bhayani', '--limit', '7']);
    expect(calls).toHaveLength(2);
    expect(res.posts).toHaveLength(10);
  });

  it('rejects handles that are not plain handles (no injection into args)', async () => {
    const run: RunCli = async () => { throw new Error('should not run'); };
    const res = await fetchXProfiles(['https://x.com/a;rm -rf'], { run, sleep: noSleep });
    expect(res.errors[0]).toContain('not a valid X handle');
  });

  it('one failing profile does not stop the others', async () => {
    let n = 0;
    const run: RunCli = async () => { if (n++ === 0) throw new Error('timeout'); return fixture; };
    const res = await fetchXProfiles(['https://x.com/a', 'https://x.com/b'], { run, sleep: noSleep });
    expect(res.errors).toHaveLength(1);
    expect(res.posts).toHaveLength(5);
    expect(res.authFailed).toBe(false);
  });

  it('stops at the first auth failure', async () => {
    const run: RunCli = async () => JSON.stringify({ ok: false, items: [], error: { message: 'login required' } });
    const res = await fetchXProfiles(['https://x.com/a', 'https://x.com/b'], { run, sleep: noSleep });
    expect(res.authFailed).toBe(true);
    expect(res.errors).toHaveLength(1);
  });
});

const searchFixture = readFileSync(resolve(__dirname, 'fixtures/x-search.json'), 'utf8');

describe('X search mode', () => {
  it('parses real search output (link tweets)', () => {
    const posts = parseTweets(searchFixture);
    expect(posts).toHaveLength(6);
    expect(posts.every((p) => /https?:\/\//.test(p.text))).toBe(true);
  });

  it('flags "RT @" text as a repost even without is_retweet', () => {
    const out = JSON.stringify({ ok: true, items: [{ raw: { id: '9', author: 'a', text: 'RT @b: hi', created_at: 'Tue Dec 15 13:08:26 +0000 2026', url: 'https://x.com/a/status/9' } }] });
    expect(parseTweets(out)[0]?.isRepost).toBe(true);
  });

  it('builds one query for several profiles with link filter and date', () => {
    const q = buildSearchQuery(['a', 'b'], new Date('2026-12-14T10:00:00Z'), true);
    expect(q).toBe('(from:a OR from:b) filter:links -filter:replies -filter:retweets since:2026-12-14');
    expect(buildSearchQuery(['a'], new Date('2026-12-14T10:00:00Z'), false)).not.toContain('filter:links');
  });

  it('chunks profiles (10 per query by default), validates handles, passes the query as one argument', async () => {
    const calls: string[][] = [];
    const run: RunCli = async (args) => { calls.push(args); return searchFixture; };
    const urls = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'].map((h) => `https://x.com/${h}`).concat('https://x.com/bad;handle');
    const res = await fetchXSearch(urls, { run, sleep: noSleep, now: new Date('2026-12-16T10:00:00Z'), requireLinks: true });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.slice(0, 2)).toEqual(['twitter', 'search']);
    expect(calls[0]?.[2]).toContain('from:a OR from:b OR from:c OR from:d OR from:e OR from:f OR from:g OR from:h OR from:i OR from:j');
    expect(calls[0]?.[2]).not.toContain('from:k');
    expect(calls[0]?.[2]).toContain('since:2026-12-15');
    expect(calls[1]?.[2]).toContain('from:k OR from:l');
    expect(res.errors.some((e) => e.includes('not a valid X handle'))).toBe(true);
  });

  it('uses the requested lookback window (backfill 7 days vs incremental 24h)', async () => {
    const calls: string[][] = [];
    const run: RunCli = async (args) => { calls.push(args); return searchFixture; };
    const now = new Date('2026-12-16T10:00:00Z');
    await fetchXSearch(['https://x.com/a'], { run, sleep: noSleep, now, sinceHours: 7 * 24 });
    await fetchXSearch(['https://x.com/a'], { run, sleep: noSleep, now, sinceHours: 24 });
    expect(calls[0]?.[2]).toContain('since:2026-12-09');
    expect(calls[1]?.[2]).toContain('since:2026-12-15');
  });

  it('uses an explicit is_reply flag when the CLI provides it', () => {
    const out = JSON.stringify({ ok: true, items: [{ raw: { id: '8', author: 'a', text: 'self thread reply', is_reply: true, created_at: 'Tue Dec 15 13:08:26 +0000 2026', url: 'https://x.com/a/status/8' } }] });
    expect(parseTweets(out)[0]?.isReply).toBe(true);
  });

  it('stops on auth failure', async () => {
    const run: RunCli = async () => JSON.stringify({ ok: false, items: [], error: { message: 'login required' } });
    const res = await fetchXSearch(['https://x.com/a'], { run, sleep: noSleep });
    expect(res.authFailed).toBe(true);
  });
});

describe('rate limiting', () => {
  const limited = JSON.stringify({ ok: false, items: [], error: { message: 'HTTP 429: SearchTimeline fetch failed - rate-limited by Twitter' } });

  it('search stops after the first 429 instead of hammering X', async () => {
    let calls = 0;
    const run: RunCli = async () => { calls++; return limited; };
    const urls = 'abcdefghijkl'.split('').map((h) => `https://x.com/${h}`); // 12 handles = 2 chunks
    const res = await fetchXSearch(urls, { run, sleep: noSleep });
    expect(res.rateLimited).toBe(true);
    expect(calls).toBe(1);
  });

  it('profile fetch stops after the first 429', async () => {
    let calls = 0;
    const run: RunCli = async () => { calls++; return limited; };
    const res = await fetchXProfiles(['https://x.com/a', 'https://x.com/b'], { run, sleep: noSleep });
    expect(res.rateLimited).toBe(true);
    expect(calls).toBe(1);
  });
});

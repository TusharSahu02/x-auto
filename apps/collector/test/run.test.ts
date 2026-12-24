import { describe, expect, it } from 'vitest';
import { parseConfig } from '@x-auto/shared';
import { fetchHackerNews } from '../src/sources/hackernews.js';
import { fetchGithubTrending } from '../src/sources/github.js';
import { fetchReddit } from '../src/sources/reddit.js';
import { runCollector } from '../src/run.js';
import type { RunCli } from '../src/sources/agentReach.js';
import { SeenStore } from '../src/pipeline/dedupe.js';
import { ArchiveStore } from '../src/archive/store.js';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const nowSec = Math.floor(new Date('2026-12-16T10:00:00Z').getTime() / 1000);

/** Fake network: routes by URL, no live calls. */
function fakeFetch(overrides: Record<string, () => Response> = {}): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0]) => {
    const url = String(input);
    for (const [needle, fn] of Object.entries(overrides)) if (url.includes(needle)) return fn();
    if (url.endsWith('/topstories.json')) return json([1, 2, 3]);
    if (url.includes('/item/1.json'))
      return json({ id: 1, type: 'story', by: 'pg', title: 'Show HN: A new AI tool', url: 'https://ai.example/tool?utm_source=hn', score: 300, descendants: 50, time: nowSec });
    if (url.includes('/item/2.json')) return json({ id: 2, type: 'comment', by: 'x', time: nowSec });
    if (url.includes('/item/3.json')) return json({ id: 3, type: 'story', dead: true, title: 'dead', time: nowSec });
    if (url.includes('api.github.com'))
      return json({ items: [{ id: 9, full_name: 'acme/ai-agent', html_url: 'https://github.com/acme/ai-agent', description: 'An AI agent', created_at: '2026-12-15T10:00:00Z', stargazers_count: 900, forks_count: 40, owner: { login: 'acme' } }] });
    if (url.includes('/api/v1/access_token')) return json({ access_token: 'tok' });
    if (url.includes('/r/programming/top'))
      return json({ data: { children: [
        { data: { id: 'r1', title: 'TypeScript AI tooling roundup', selftext: '', author: 'u1', permalink: '/r/programming/comments/r1/x/', url: 'https://ai.example/tool', created_utc: nowSec, score: 900, num_comments: 80, is_self: false } },
        { data: { id: 'r2', title: 'Stickied weekly thread', author: 'mod', permalink: '/r/programming/comments/r2/x/', created_utc: nowSec, score: 5, num_comments: 1, stickied: true } },
      ] } });
    return json({}, 404);
  }) as typeof fetch;
}

describe('sources (fake network)', () => {
  it('fetches Hacker News stories only (skips comments, dead items)', async () => {
    const posts = await fetchHackerNews({ fetch: fakeFetch(), limit: 3 });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ platform: 'hn', sourceId: '1', authorHandle: 'pg' });
    expect(posts[0]?.metrics).toEqual({ score: 300, replies: 50 });
  });

  it('fetches GitHub trending repos', async () => {
    const posts = await fetchGithubTrending({ fetch: fakeFetch(), now: new Date('2026-12-16T12:00:00Z') });
    expect(posts[0]).toMatchObject({ platform: 'github', sourceId: '9', text: 'acme/ai-agent: An AI agent' });
    expect(posts[0]?.metrics.score).toBe(900);
  });

  it('fetches Reddit via OAuth, skips stickied, isolates per-subreddit errors', async () => {
    const { posts, errors } = await fetchReddit(
      { clientId: 'id', clientSecret: 's', userAgent: 'test', fetch: fakeFetch() },
      ['programming', 'doesnotexist'],
      [],
    );
    expect(posts.map((p) => p.sourceId)).toEqual(['r1']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('r/doesnotexist');
  });

  it('throws when the Reddit token request fails', async () => {
    const f = fakeFetch({ '/api/v1/access_token': () => json({}, 401) });
    await expect(fetchReddit({ clientId: 'a', clientSecret: 'b', userAgent: 't', fetch: f }, ['programming'], [])).rejects.toThrow(/token/);
  });
});

const fakeX = async () =>
  JSON.stringify({ ok: true, items: [{ raw: { id: 'x1', author: 'someone', text: 'New AI coding agent ships today', likes: 400, retweets: 50, replies: 20, is_retweet: false, created_at: 'Wed Dec 16 09:00:00 +0000 2026', url: 'https://x.com/someone/status/x1', media_urls: [] } }] });

describe('runCollector', () => {
  const cfg = parseConfig({
    niche: 'tech',
    sources: { subreddits: ['programming'], hackernews: true, github_trending: true, x_profiles: ['https://x.com/someone'] },
    filters: { min_reddit_score: 200, max_age_hours: 24, keywords_include: ['AI'] },
  });
  const env = { REDDIT_CLIENT_ID: 'id', REDDIT_CLIENT_SECRET: 's' };
  const now = new Date('2026-12-16T11:00:00Z');

  it('runs end to end: filters, dedupes the HN/Reddit same-URL story, ranks, skips X', async () => {
    const store = new SeenStore(':memory:');
    const { ranked, summary } = await runCollector(cfg, { store, env, now, fetch: fakeFetch(), runCli: fakeX, xDelayMs: () => 0 });
    const ids = ranked.map((r) => `${r.post.platform}:${r.post.sourceId}`);
    // HN item 1 and Reddit r1 share the same external URL -> only the higher-ranked survives
    expect(ids.filter((i) => i.startsWith('hn:') || i.startsWith('reddit:'))).toHaveLength(1);
    expect(ids).toContain('github:9');
    expect(summary.sources.find((s) => s.source === 'x')?.status).toBe('ok');
    expect(ids.some((i) => i.startsWith('x:'))).toBe(true);
    expect(summary.kept).toBe(ranked.length);
  });

  it('one failing source does not abort the run', async () => {
    const store = new SeenStore(':memory:');
    const f = fakeFetch({ 'api.github.com': () => json({}, 500) });
    const { summary, ranked } = await runCollector(cfg, { store, env, now, fetch: f, runCli: fakeX, xDelayMs: () => 0 });
    expect(summary.sources.find((s) => s.source === 'github')?.status).toBe('failed');
    expect(ranked.length).toBeGreaterThan(0);
  });

  it('skips Reddit when credentials are missing', async () => {
    const store = new SeenStore(':memory:');
    const { summary } = await runCollector(cfg, { store, env: {}, now, fetch: fakeFetch(), runCli: fakeX, xDelayMs: () => 0 });
    expect(summary.sources.find((s) => s.source === 'reddit')?.status).toBe('skipped');
  });
});

describe('runCollector X failures', () => {
  const cfg = parseConfig({ niche: 'tech', sources: { x_profiles: ['https://x.com/someone'], hackernews: true } });
  const now = new Date('2026-12-16T11:00:00Z');

  it('X login failure is reported but HN still works', async () => {
    const store = new SeenStore(':memory:');
    const runCli = async () => JSON.stringify({ ok: false, items: [], error: { message: 'login required' } });
    const { summary } = await runCollector(cfg, { store, env: {}, now, fetch: fakeFetch(), runCli, xDelayMs: () => 0 });
    const x = summary.sources.find((s) => s.source === 'x');
    expect(x?.status).toBe('failed');
    expect(x?.note).toContain('agent-reach login twitter');
    expect(summary.sources.find((s) => s.source === 'hn')?.status).toBe('ok');
  });

  it('reports X as failed when every profile fails', async () => {
    const store = new SeenStore(':memory:');
    const runCli = async () => JSON.stringify({ ok: false, items: [], error: { message: 'OpenCLI requires Node.js >= 20' } });
    const { summary } = await runCollector(cfg, { store, env: {}, now, fetch: fakeFetch(), runCli, xDelayMs: () => 0, only: 'x' });
    expect(summary.sources.find((s) => s.source === 'x')?.status).toBe('failed');
  });
});

describe('runCollector link gate', () => {
  const cfg = parseConfig({
    niche: 'tech',
    sources: { x_profiles: ['https://x.com/a', 'https://x.com/b'] },
    filters: { require_link: true, min_likes: 10, max_age_hours: 48 },
  });
  const now = new Date('2026-12-16T11:00:00Z');
  const tweet = (id: string, text: string, likes: number) => ({
    raw: { id, author: 'curator', text, likes, retweets: 0, replies: 0, is_retweet: false, created_at: 'Wed Dec 16 09:00:00 +0000 2026', url: `https://x.com/curator/status/${id}`, media_urls: [] },
  });
  const runCli = async () =>
    JSON.stringify({ ok: true, items: [
      tweet('1', 'Great free tool https://t.co/aaa', 500),
      tweet('2', 'just vibes, no link', 900),
      tweet('3', 'quote of https://t.co/bbb', 300),   // internal x.com link only
      tweet('4', 'same tool again https://t.co/ccc', 200), // same destination as #1
    ] });
  const resolver = async (u: string) =>
    ({ 'https://t.co/aaa': 'https://example.com/tool?utm_source=x', 'https://t.co/bbb': 'https://x.com/other/status/5', 'https://t.co/ccc': 'https://example.com/tool' })[u] ?? null;

  it('keeps only tweets sharing a new external link, with resolved links attached', async () => {
    const store = new SeenStore(':memory:');
    const { ranked, summary } = await runCollector(cfg, { store, env: {}, now, runCli, resolver, xDelayMs: () => 0, only: 'x' });
    expect(ranked.map((r) => r.post.sourceId)).toEqual(['1']);
    expect(ranked[0]?.post.links).toEqual(['https://example.com/tool']);
    expect(ranked[0]?.post.text).toContain('example.com/tool');
    expect(summary.linkGateDropped).toBeGreaterThanOrEqual(2);
  });

  it('drops a link that was already posted in an earlier run', async () => {
    const store = new SeenStore(':memory:');
    const first = await runCollector(cfg, { store, env: {}, now, runCli, resolver, xDelayMs: () => 0, only: 'x' });
    store.markSeen(first.ranked.map((r) => r.post), now);
    const second = await runCollector(cfg, { store, env: {}, now, runCli, resolver, xDelayMs: () => 0, only: 'x' });
    expect(second.ranked).toHaveLength(0);
  });
});

describe('runCollector X backfill and archive', () => {
  const cfg = parseConfig({
    niche: 'tech',
    sources: { x_profiles: ['https://x.com/a', 'https://x.com/b'], x_backfill_days: 7, x_incremental_hours: 24, x_search_chunk_size: 10 },
    filters: { max_age_hours: 24 },
  });
  const now = new Date('2026-12-16T10:00:00Z');
  const empty = JSON.stringify({ ok: true, items: [] });

  it('backfills 7 days once, then switches to 1-day incremental searches', async () => {
    const store = new SeenStore(':memory:');
    const queries: string[] = [];
    const runCli: RunCli = async (args) => { queries.push(args[2] ?? ''); return empty; };

    const first = await runCollector(cfg, { store, env: {}, now, runCli, xDelayMs: () => 0, only: 'x' });
    expect(first.summary.xBackfill).toBe(true);
    expect(queries[0]).toContain('since:2026-12-09');
    expect(store.getMeta('x_backfill_done')).toBe(now.toISOString());

    const second = await runCollector(cfg, { store, env: {}, now, runCli, xDelayMs: () => 0, only: 'x' });
    expect(second.summary.xBackfill).toBe(false);
    expect(queries[1]).toContain('since:2026-12-15');
  });

  it('dry-run does not consume the one-time backfill', async () => {
    const store = new SeenStore(':memory:');
    const runCli: RunCli = async () => empty;
    await runCollector(cfg, { store, env: {}, now, runCli, xDelayMs: () => 0, only: 'x', persistState: false });
    expect(store.getMeta('x_backfill_done')).toBeNull();
    const second = await runCollector(cfg, { store, env: {}, now, runCli, xDelayMs: () => 0, only: 'x', persistState: false });
    expect(second.summary.xBackfill).toBe(true);
  });

  it('feeds unseen archived X posts within the backfill window and not older ones', async () => {
    const store = new SeenStore(':memory:');
    const archive = new ArchiveStore(':memory:');
    const base = { authorHandle: 'a', url: 'https://x.com/a/status/', metrics: { likes: 500 }, media: [], isReply: false, isRepost: false };
    archive.upsert([
      { ...base, platform: 'x', sourceId: 'recent', url: 'https://x.com/a/status/recent', text: 'Free AI tool for devs', createdAt: '2026-12-13T10:00:00.000Z' },
      { ...base, platform: 'x', sourceId: 'old', url: 'https://x.com/a/status/old', text: 'Very old AI tool', createdAt: '2026-12-01T10:00:00.000Z' },
    ]);
    const emptyRun: RunCli = async () => empty;
    const first = await runCollector(cfg, { store, archive, env: {}, now, runCli: emptyRun, xDelayMs: () => 0, only: 'x' });
    expect(first.ranked.map((r) => r.post.sourceId)).toEqual(['recent']);

    store.markSeen(first.ranked.map((r) => r.post), now);
    const second = await runCollector(cfg, { store, archive, env: {}, now, runCli: emptyRun, xDelayMs: () => 0, only: 'x' });
    expect(second.ranked).toHaveLength(0);
    archive.close();
  });
});

describe('runCollector X rate limit', () => {
  it('does not fall back to timelines when search is rate-limited', async () => {
    const cfg = parseConfig({ niche: 'tech', sources: { x_profiles: ['https://x.com/a'] } });
    let calls = 0;
    const runCli = async () => { calls++; return JSON.stringify({ ok: false, items: [], error: { message: 'HTTP 429 rate-limited' } }); };
    const { summary } = await runCollector(cfg, { store: new SeenStore(':memory:'), env: {}, now: new Date(), runCli, xDelayMs: () => 0, only: 'x' });
    expect(calls).toBe(1);
    expect(summary.sources.find((s) => s.source === 'x')?.note).toContain('rate-limited');
  });
});

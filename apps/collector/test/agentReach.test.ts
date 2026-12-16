import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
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

import { describe, expect, it } from 'vitest';
import { parseConfig, type RawPost } from '@x-auto/shared';
import { filterPosts } from '../src/pipeline/filter.js';

const now = new Date('2026-12-16T12:00:00Z');
const cfg = parseConfig({
  niche: 'tech',
  filters: { min_likes: 50, min_reddit_score: 200, max_age_hours: 24, keywords_include: ['AI', 'TypeScript'], keywords_exclude: ['giveaway'] },
}).filters;

function post(over: Partial<RawPost> & { sourceId: string }): RawPost {
  return {
    platform: 'x',
    authorHandle: 'dev',
    url: `https://x.com/dev/status/${over.sourceId}`,
    text: 'TypeScript 6 adds something nice',
    createdAt: '2026-12-16T10:00:00Z',
    metrics: { likes: 100 },
    media: [],
    isReply: false,
    isRepost: false,
    ...over,
  };
}

describe('filterPosts', () => {
  it('keeps a good post', () => {
    expect(filterPosts([post({ sourceId: '1' })], cfg, { now })).toHaveLength(1);
  });

  it('drops old posts, replies and reposts', () => {
    const posts = [
      post({ sourceId: 'old', createdAt: '2026-12-14T10:00:00Z' }),
      post({ sourceId: 'reply', isReply: true }),
      post({ sourceId: 'rt', isRepost: true }),
    ];
    expect(filterPosts(posts, cfg, { now })).toHaveLength(0);
  });

  it('applies min_likes (X) and min_reddit_score, with per-handle override', () => {
    const lowX = post({ sourceId: 'lx', metrics: { likes: 10 } });
    const lowReddit = post({ sourceId: 'lr', platform: 'reddit', metrics: { score: 50 } });
    expect(filterPosts([lowX, lowReddit], cfg, { now })).toHaveLength(0);
    const overridden = filterPosts([lowX], cfg, { now, minLikesByHandle: new Map([['dev', 5]]) });
    expect(overridden).toHaveLength(1);
  });

  it('applies include/exclude keywords, matching short keywords as whole words', () => {
    const noKw = post({ sourceId: 'k1', text: 'Gardening tips for spring' });
    const mail = post({ sourceId: 'k2', text: 'Email maintenance windows' }); // "ai" inside "email"/"maintenance"
    const ai = post({ sourceId: 'k3', text: 'New AI model released' });
    const spam = post({ sourceId: 'k4', text: 'TypeScript giveaway!' });
    const out = filterPosts([noKw, mail, ai, spam], cfg, { now });
    expect(out.map((p) => p.sourceId)).toEqual(['k3']);
  });

  it('honours the blocklist', () => {
    expect(filterPosts([post({ sourceId: 'b' })], cfg, { now, blocklist: ['@Dev'] })).toHaveLength(0);
  });

  it('gives GitHub repos a 7-day window', () => {
    const repo = post({
      sourceId: 'g',
      platform: 'github',
      text: 'acme/ai-tool: an AI helper',
      createdAt: '2026-12-12T12:00:00Z',
      metrics: { score: 300 },
    });
    expect(filterPosts([repo], cfg, { now })).toHaveLength(1);
  });

  it('allows older X posts only when xMaxAgeHours is set (archive backfill)', () => {
    const old = post({ sourceId: 'old-x', createdAt: '2026-12-13T12:00:00Z' });
    expect(filterPosts([old], cfg, { now })).toHaveLength(0);
    expect(filterPosts([old], cfg, { now, xMaxAgeHours: 7 * 24 })).toHaveLength(1);
  });
});

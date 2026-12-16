import { describe, expect, it } from 'vitest';
import { engagement, rankPosts, recencyDecay, type RawPost } from '../src/index.js';

const now = new Date('2026-12-16T12:00:00Z');

function post(over: Partial<RawPost> & { sourceId: string }): RawPost {
  return {
    platform: 'reddit',
    authorHandle: 'a',
    url: `https://example.com/${over.sourceId}`,
    text: 't',
    createdAt: '2026-12-16T11:00:00Z',
    metrics: { score: 100 },
    media: [],
    isReply: false,
    isRepost: false,
    ...over,
  };
}

describe('ranking', () => {
  it('computes engagement per platform', () => {
    expect(engagement(post({ sourceId: '1', platform: 'x', metrics: { likes: 10, reposts: 5, replies: 2 } }))).toBe(22);
    expect(engagement(post({ sourceId: '2', platform: 'reddit', metrics: { score: 100, replies: 20 } }))).toBe(110);
    expect(engagement(post({ sourceId: '3', platform: 'github', metrics: { score: 500 } }))).toBe(500);
  });

  it('recency decay is 1 for new posts and decreases', () => {
    expect(recencyDecay(0)).toBeCloseTo(1);
    expect(recencyDecay(10)).toBeLessThan(recencyDecay(2));
  });

  it('ranks fresher posts above older ones at equal engagement', () => {
    const fresh = post({ sourceId: 'fresh', createdAt: '2026-12-16T11:30:00Z' });
    const old = post({ sourceId: 'old', createdAt: '2026-12-15T14:00:00Z' });
    const ranked = rankPosts([old, fresh], now);
    expect(ranked[0]?.post.sourceId).toBe('fresh');
  });

  it('ranks higher engagement above lower at equal age', () => {
    const big = post({ sourceId: 'big', metrics: { score: 5000 } });
    const small = post({ sourceId: 'small', metrics: { score: 50 } });
    expect(rankPosts([small, big], now)[0]?.post.sourceId).toBe('big');
  });

  it('applies source weights', () => {
    const a = post({ sourceId: 'a', authorHandle: 'vip', metrics: { score: 100 } });
    const b = post({ sourceId: 'b', authorHandle: 'nobody', metrics: { score: 120 } });
    const ranked = rankPosts([a, b], now, (p) => (p.authorHandle === 'vip' ? 3 : 1));
    expect(ranked[0]?.post.sourceId).toBe('a');
  });

  it('returns scores in 0..1 times weight and handles empty input', () => {
    expect(rankPosts([], now)).toEqual([]);
    const [r] = rankPosts([post({ sourceId: 'x' })], now);
    expect(r?.score).toBeGreaterThan(0);
    expect(r?.score).toBeLessThanOrEqual(1);
  });
});

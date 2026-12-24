import { describe, expect, it } from 'vitest';
import type { RawPost } from '@x-auto/shared';
import { ArchiveStore } from '../src/archive/store.js';

const post = (id: string, over: Partial<RawPost> = {}): RawPost => ({
  platform: 'x',
  sourceId: id,
  authorHandle: 'dev',
  url: `https://x.com/dev/status/${id}`,
  text: `post ${id}`,
  createdAt: '2026-12-15T10:00:00.000Z',
  metrics: { likes: 100 },
  media: [],
  isReply: false,
  isRepost: false,
  ...over,
});

describe('ArchiveStore', () => {
  it('stores all fetched posts (including replies, reposts and media metadata) and dedupes by id', () => {
    const a = new ArchiveStore(':memory:');
    const reply = post('r1', { isReply: true, text: '@bob reply', media: [{ type: 'image', url: 'https://pbs.twimg.com/x.jpg' }] });
    const rt = post('r2', { isRepost: true, text: 'RT @a: hi' });
    expect(a.upsert([post('1'), reply, rt], new Date('2026-12-16T00:00:00Z'))).toBe(3);
    a.upsert([post('1', { text: 'updated text', metrics: { likes: 999 } })], new Date('2026-12-16T01:00:00Z'));
    expect(a.count()).toBe(3);
    expect(a.count('x')).toBe(3);
    expect(a.recentSince('x', '2026-12-01T00:00:00.000Z').find((p) => p.sourceId === '1')).toMatchObject({
      text: 'updated text',
      metrics: { likes: 999 },
    });
    expect(a.recentSince('x', '2026-12-01T00:00:00.000Z').find((p) => p.sourceId === 'r1')).toMatchObject({
      isReply: true,
      media: [{ type: 'image', url: 'https://pbs.twimg.com/x.jpg' }],
    });
    a.close();
  });

  it('filters recent posts by platform and createdAt, newest first', () => {
    const a = new ArchiveStore(':memory:');
    a.upsert([
      post('old', { createdAt: '2026-12-01T10:00:00.000Z' }),
      post('new', { createdAt: '2026-12-15T10:00:00.000Z' }),
      post('hn', { platform: 'hn', sourceId: 'h1', url: 'https://news.ycombinator.com/item?id=1', createdAt: '2026-12-15T11:00:00.000Z' }),
    ]);
    const x = a.recentSince('x', '2026-12-10T00:00:00.000Z');
    expect(x.map((p) => p.sourceId)).toEqual(['new']);
    a.close();
  });
});

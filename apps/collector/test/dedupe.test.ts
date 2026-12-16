import { describe, expect, it } from 'vitest';
import type { RawPost } from '@x-auto/shared';
import { dedupePosts, SeenStore } from '../src/pipeline/dedupe.js';

function post(id: string, text: string, url = `https://example.com/${id}`, platform: RawPost['platform'] = 'hn'): RawPost {
  return {
    platform,
    sourceId: id,
    authorHandle: 'a',
    url,
    text,
    createdAt: '2026-12-16T10:00:00Z',
    metrics: { score: 10 },
    media: [],
    isReply: false,
    isRepost: false,
  };
}

describe('dedupePosts', () => {
  it('drops posts already seen by id', () => {
    const store = new SeenStore(':memory:');
    store.markSeen([post('1', 'Alpha story about runtimes')]);
    const out = dedupePosts([post('1', 'Alpha story about runtimes'), post('2', 'Totally different topic here')], store);
    expect(out.map((p) => p.sourceId)).toEqual(['2']);
  });

  it('drops same-URL duplicates across sources (tracking params ignored)', () => {
    const store = new SeenStore(':memory:');
    const a = post('a', 'Deno 3 released today', 'https://deno.com/blog/3?utm_source=hn', 'hn');
    const b = post('b', 'Deno three is out and fast', 'https://www.deno.com/blog/3/', 'reddit');
    expect(dedupePosts([a, b], store)).toHaveLength(1);
  });

  it('drops near-duplicate texts within a batch, keeping the first', () => {
    const store = new SeenStore(':memory:');
    const a = post('a', 'Node 22 becomes LTS with a new permission model');
    const b = post('b', 'Node 22 becomes LTS with a new permission model!');
    const c = post('c', 'Rust async runtime benchmark results are in');
    expect(dedupePosts([a, b, c], store).map((p) => p.sourceId)).toEqual(['a', 'c']);
  });

  it('markSeen is idempotent', () => {
    const store = new SeenStore(':memory:');
    store.markSeen([post('1', 'x')]);
    expect(() => store.markSeen([post('1', 'x')])).not.toThrow();
    expect(store.hasId('hn', '1')).toBe(true);
    expect(store.hasId('hn', '2')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import type { RawPost } from '@x-auto/shared';
import { cleanUrl, enrichLinks, extractUrls, linkLabel, type Resolver } from '../src/pipeline/links.js';

function post(text: string): RawPost {
  return {
    platform: 'x', sourceId: '1', authorHandle: 'dev', url: 'https://x.com/dev/status/1', text,
    createdAt: '2026-12-16T10:00:00Z', metrics: { likes: 100 }, media: [], isReply: false, isRepost: false,
  };
}

describe('link helpers', () => {
  it('extracts URLs and strips trailing ellipsis/punctuation', () => {
    expect(extractUrls('Hi https://t.co/abc… and (https://t.co/def). ok')).toEqual(['https://t.co/abc', 'https://t.co/def']);
  });
  it('cleans tracking params and bare-host slash', () => {
    expect(cleanUrl('https://tdd.cat/?utm_source=x&fbclid=1')).toBe('https://tdd.cat');
    expect(cleanUrl('https://github.com/a/b?tab=readme#top')).toBe('https://github.com/a/b?tab=readme');
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
  });
  it('labels links', () => {
    expect(linkLabel('https://www.github.com/a/b/')).toBe('github.com/a/b');
  });
});

describe('enrichLinks', () => {
  const map: Record<string, string | null> = {
    'https://t.co/a': 'https://github.com/x/y?utm_source=tw',
    'https://t.co/b': 'https://x.com/foo/status/1',
    'https://t.co/c': null,
    'https://t.co/d': 'https://spam.example/buy',
    'https://t.co/e': 'https://tdd.cat/',
  };
  let calls = 0;
  const resolver: Resolver = async (u) => { calls++; return map[u] ?? null; };

  it('keeps only external, resolvable, non-blocked links and relabels the text', async () => {
    const [p] = await enrichLinks([post('Great: 1. https://t.co/a 2. https://t.co/b 3. https://t.co/c 4. https://t.co/d 5. https://t.co/e')], {
      resolver, maxLinks: 3, blockedDomains: ['spam.example'],
    });
    expect(p?.links).toEqual(['https://github.com/x/y', 'https://tdd.cat']);
    expect(p?.text).toContain('github.com/x/y');
    expect(p?.text).not.toMatch(/https?:\/\//);
  });

  it('caps the number of links and resolves a repeated link once', async () => {
    calls = 0;
    const out = await enrichLinks([post('https://t.co/a https://t.co/e'), post('https://t.co/a')], { resolver, maxLinks: 1 });
    expect(out[0]?.links).toHaveLength(1);
    expect(calls).toBe(2); // t.co/a once (cached), t.co/e once
  });

  it('survives a resolver that throws', async () => {
    const boom: Resolver = async () => { throw new Error('net'); };
    const [p] = await enrichLinks([post('look https://t.co/a')], { resolver: boom, maxLinks: 3 });
    expect(p?.links).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  handleFromUrl,
  jaccard,
  levenshteinSimilarity,
  normalizeUrl,
  similarity,
  tokenize,
} from '../src/index.js';

describe('text utils', () => {
  it('tokenizes and strips URLs', () => {
    expect(tokenize('Hello, World! https://x.com/a?b=1 TS5')).toEqual(['hello', 'world', 'ts5']);
  });

  it('jaccard: identical = 1, disjoint = 0', () => {
    expect(jaccard('node is fast', 'Node is FAST')).toBe(1);
    expect(jaccard('alpha beta', 'gamma delta')).toBe(0);
  });

  it('levenshtein similarity is high for tiny edits', () => {
    expect(levenshteinSimilarity('typescript 5.6 released', 'typescript 5.6 release')).toBeGreaterThan(0.9);
    expect(levenshteinSimilarity('abc', 'xyz')).toBe(0);
  });

  it('similarity takes the max of both measures', () => {
    const a = 'Node 22 is now LTS with a new permission model';
    expect(similarity(a, a)).toBe(1);
    expect(similarity(a, 'Rust async runtime benchmark results')).toBeLessThan(0.3);
  });

  it('normalizes URLs (host, www, tracking params, hash, trailing slash)', () => {
    expect(normalizeUrl('https://WWW.Example.com/post/?utm_source=x&b=2&a=1#frag')).toBe(
      'https://example.com/post?a=1&b=2',
    );
    expect(normalizeUrl('not a url')).toBe('not a url');
  });

  it('extracts handles from profile URLs', () => {
    expect(handleFromUrl('https://x.com/SomeAccount')).toBe('someaccount');
    expect(handleFromUrl('https://reddit.com/user/example/')).toBe('example');
  });
});

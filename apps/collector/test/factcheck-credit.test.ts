import { describe, expect, it } from 'vitest';
import { checkFacts, significantNumbers } from '../src/pipeline/factCheck.js';
import { bodyBudget, composeTweet, creditLine } from '../src/pipeline/credit.js';

describe('factCheck', () => {
  it('ignores small plain integers, keeps versions, percentages and large numbers', () => {
    expect([...significantNumbers('3 ways to run Node 22.1 at 45% for 1,200 users')].sort()).toEqual(
      ['1200', '22.1', '45%'].sort(),
    );
  });

  it('passes when numbers are preserved in different words', () => {
    const r = checkFacts('Node 22 is now LTS, 30% faster startup', 'Node 22 hits LTS and boots 30% faster');
    expect(r.ok).toBe(true);
  });

  it('flags a dropped number', () => {
    const r = checkFacts('Raised $50M at a 400M valuation', 'Raised $50M in funding');
    expect(r.ok).toBe(false);
    expect(r.missing).toContain('400m');
  });

  it('flags an invented number', () => {
    const r = checkFacts('New release is faster', 'New release is 3x faster, 200% better');
    expect(r.invented).toContain('200%');
  });

  it('treats 1,200 and 1200 as the same number', () => {
    expect(checkFacts('1,200 stars', '1200 stars already').ok).toBe(true);
  });
});

describe('credit', () => {
  const x = { platform: 'x', authorHandle: 'dev', url: 'https://x.com/dev/status/1' } as const;
  it('builds attribution lines per platform', () => {
    expect(creditLine(x, 'via_handle')).toBe('via @dev');
    expect(creditLine({ ...x, platform: 'reddit' }, 'via_handle')).toBe('via u/dev');
    expect(creditLine({ ...x, platform: 'hn', url: 'https://a.io/p' }, 'via_handle')).toBe('via https://a.io/p');
    expect(creditLine(x, 'link')).toBe(x.url);
    expect(creditLine(x, 'none')).toBe('');
  });
  it('reserves room for the credit line', () => {
    expect(bodyBudget(280, '')).toBe(280);
    expect(bodyBudget(280, 'via @dev')).toBe(270);
    expect(composeTweet('Hello', 'via @dev')).toBe('Hello\n\nvia @dev');
    expect(composeTweet('Hello', '')).toBe('Hello');
  });
});

import type { Credit, RawPost } from '@x-auto/shared';

/** Attribution line appended in code (never written by the LLM). Empty string when credit is "none". */
export function creditLine(post: Pick<RawPost, 'platform' | 'authorHandle' | 'url'>, credit: Credit): string {
  if (credit === 'none') return '';
  if (credit === 'link') return post.url;
  switch (post.platform) {
    case 'x':
    case 'github':
      return `via @${post.authorHandle.replace(/^@/, '')}`;
    case 'reddit':
      return `via u/${post.authorHandle}`;
    case 'hn':
      return `via ${post.url}`; // HN usernames mean little to readers; link instead
  }
}

export function composeTweet(body: string, line: string): string {
  return line ? `${body}\n\n${line}` : body;
}

/** Characters left for the LLM-written body once the credit line is reserved. */
export function bodyBudget(maxLength: number, line: string): number {
  return line ? maxLength - line.length - 2 : maxLength;
}

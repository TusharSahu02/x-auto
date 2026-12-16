import { tweetLength, type Credit, type RawPost } from '@x-auto/shared';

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

/** Characters left for the LLM-written body once everything after it (links, credit) is reserved. URLs count 23. */
export function bodyBudget(maxLength: number, tail: string): number {
  return tail ? maxLength - tweetLength(tail) - 2 : maxLength;
}

/** Everything appended after the body: resolved links, then the attribution line. */
export function tailFor(links: string[], line: string): string {
  return [links.join('\n'), line].filter(Boolean).join('\n\n');
}

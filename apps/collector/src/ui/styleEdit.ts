import type { RawPost } from '@x-auto/shared';
import { enrichLinks, type Resolver } from '../pipeline/links.js';
import { parseTweetUrl } from '../sources/tweetByUrl.js';

const LINK_ONLY = /^(\s*(?:\d+[.)]|[-*])\s+)(https?:\/\/\S+)\s*$/;

/** Plain text of a tweet for use as a style example: links relabeled (tdd.cat), newlines flattened. */
export async function exampleText(url: string, fetchTweet: (u: string) => Promise<RawPost>, resolver: Resolver): Promise<string> {
  const [p] = await enrichLinks([await fetchTweet(url)], { resolver, maxLinks: 4 });
  return (p?.text ?? '').replace(/\s*\n+\s*/g, ' / ').trim();
}

/** Replace every example that is only a tweet link with that tweet's text. Failures are left untouched. */
export async function replaceLinkExamples(
  md: string,
  fetchText: (url: string) => Promise<string>,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<{ md: string; replaced: number; failed: string[] }> {
  const lines = md.split('\n');
  let replaced = 0;
  const failed: string[] = [];
  let first = true;
  for (let i = 0; i < lines.length; i++) {
    const m = LINK_ONLY.exec(lines[i] as string);
    if (!m || !parseTweetUrl(m[2] as string)) continue;
    if (!first) await sleep(1500); // be gentle: one read at a time
    first = false;
    try {
      lines[i] = `${m[1]}${await fetchText(m[2] as string)}`;
      replaced++;
    } catch (err) {
      failed.push(`${m[2]}: ${(err as Error).message}`);
    }
  }
  return { md: lines.join('\n'), replaced, failed };
}

/** Append a numbered example to the "Example posts" section (created if missing). */
export function addExample(md: string, text: string): string {
  const lines = md.split('\n');
  const h = lines.findIndex((l) => /^##\s+Example posts/i.test(l));
  if (h < 0) return `${md.trimEnd()}\n\n## Example posts\n1. ${text}\n`;
  let end = lines.findIndex((l, i) => i > h && /^##\s/.test(l));
  if (end < 0) end = lines.length;
  let last = h;
  let n = 0;
  for (let i = h + 1; i < end; i++) {
    if (/^\s*\d+[.)]\s+\S/.test(lines[i] as string)) n++;
    if ((lines[i] as string).trim()) last = i;
  }
  lines.splice(last + 1, 0, `${n + 1}. ${text}`);
  return lines.join('\n');
}

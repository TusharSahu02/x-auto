import { draftPostSchema, type Config, type RawPost } from '@x-auto/shared';
import { sendDraft } from '../bot/notify.js';
import { editConfigFile, addSource } from '../config-edit.js';
import type { LlmClient } from '../llm/client.js';
import { enrichLinks, type Resolver } from '../pipeline/links.js';
import { loadStyle, rewritePost } from '../pipeline/rewrite.js';
import type { QueueStore } from '../queue/store.js';
import { parseTweetUrl } from '../sources/tweetByUrl.js';
import type { TelegramApi } from '../telegram/api.js';

export interface AddTweetDeps {
  queue: QueueStore;
  cfg: Config;
  configPath: string;
  stylePath: string;
  llm: LlmClient | null;
  fetchTweet: (url: string) => Promise<RawPost>;
  resolver: Resolver;
  api?: TelegramApi | undefined;
  ownerId?: number | undefined;
  now: Date;
}

export type AddTweetResult = { ok: true; id: number; note: string } | { ok: false; error: string };

/**
 * Manual add: fetch the tweet you liked, resolve its links, rewrite it with the same checks as scraped
 * posts (no copying, numbers kept, links and credit added by code), then queue it as pending_approval.
 * The usefulness score is skipped because you chose it. It still needs your approval.
 */
export async function addTweetByUrl(url: string, watchAuthor: boolean, d: AddTweetDeps): Promise<AddTweetResult> {
  const ref = parseTweetUrl(url);
  if (!ref) return { ok: false, error: 'That does not look like a tweet link (expected x.com/<user>/status/<id>).' };
  if (!d.llm) return { ok: false, error: 'No LLM configured: set LLM_API_KEY in .env and restart the bot.' };

  let post: RawPost;
  try {
    post = await d.fetchTweet(url);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }

  const enriched = await enrichLinks([post], { resolver: d.resolver, maxLinks: d.cfg.filters.max_links, blockedDomains: d.cfg.filters.blocked_link_domains });
  post = enriched[0] ?? post;
  const links = post.links ?? [];

  for (const l of links) {
    const dup = d.queue.findByLink(l);
    if (dup) return { ok: false, error: `That link is already in the queue (#${dup.id}, ${dup.status}).` };
  }

  const res = await rewritePost(post, {
    llm: d.llm,
    style: loadStyle(d.stylePath),
    cfg: d.cfg.rewrite,
    recent: d.queue.recentTexts(50),
    instructions: [...d.cfg.sources.x_profiles].find((e) => e.url.toLowerCase().endsWith(`/${post.authorHandle.toLowerCase()}`))?.instructions,
  });
  if (!res.ok) return { ok: false, error: `The rewrite did not pass the checks: ${res.reason}. Try again, or edit by hand in the queue.` };

  const parsed = draftPostSchema.safeParse({
    platform: 'x',
    sourceId: post.sourceId,
    sourceUrl: post.url,
    sourceHandle: post.authorHandle,
    text: res.text,
    credit: d.cfg.rewrite.credit,
    ...(links.length ? { links } : {}),
    score: 1,
    createdAt: d.now.toISOString(),
  });
  if (!parsed.success) return { ok: false, error: `Draft was invalid: ${parsed.error.issues[0]?.message}` };

  const expiresAt = new Date(d.now.getTime() + d.cfg.queue.expire_after_hours * 3_600_000).toISOString();
  const id = d.queue.enqueue(parsed.data, expiresAt, d.now);
  if (id === null) return { ok: false, error: 'That tweet is already in the queue.' };

  const notes: string[] = [];
  if (links.length === 0) notes.push('it has no external link');
  if (d.api && d.ownerId) {
    try {
      const item = d.queue.get(id);
      if (item) await sendDraft(item, d.api, d.ownerId, d.queue);
    } catch {
      notes.push('Telegram could not be reached (the bot resends it on its next start)');
    }
  }
  if (watchAuthor) {
    try {
      editConfigFile(d.configPath, (doc) => void addSource(doc, 'x_profiles', `https://x.com/${post.authorHandle}`));
      notes.push(`@${post.authorHandle} added to your sources (applies from the next scraper run)`);
    } catch (err) {
      notes.push(`could not add the source: ${(err as Error).message}`);
    }
  }
  return { ok: true, id, note: notes.join('; ') };
}

import { rawPostSchema, type RawPost } from '@x-auto/shared';
import { AgentReachError, defaultRunCli, type RunCli } from './agentReach.js';

const TWEET_URL = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:[/?#].*)?$/i;

export function parseTweetUrl(input: string): { handle: string; id: string } | null {
  const m = TWEET_URL.exec(input.trim());
  return m ? { handle: m[1] as string, id: m[2] as string } : null;
}

/**
 * Read one tweet through `agent-reach read` (public web path, not X's search API, so it does not
 * count against the X rate limit). Metrics are unknown here and set to 0: you picked this tweet yourself.
 */
export async function fetchTweetByUrl(url: string, opts: { run?: RunCli; now?: Date } = {}): Promise<RawPost> {
  const ref = parseTweetUrl(url);
  if (!ref) throw new AgentReachError('That does not look like a tweet link (expected x.com/<user>/status/<id>)', 'BAD_URL');
  const run = opts.run ?? defaultRunCli;
  const canonical = `https://x.com/${ref.handle}/status/${ref.id}`;

  let json: { ok?: boolean; items?: { text?: string; published_at?: string }[]; error?: { message?: string } };
  try {
    json = JSON.parse(await run(['read', canonical], 60_000));
  } catch (err) {
    throw new AgentReachError(`Could not read the tweet: ${(err as Error).message}`, 'READ_FAILED');
  }
  if (!json.ok || !json.items?.[0]?.text) throw new AgentReachError(`Could not read the tweet: ${json.error?.message ?? 'empty result'}`, 'READ_FAILED');

  const page = json.items[0];
  const m = /^#{1,3} .* on X: "([\s\S]*?)"\s*$/m.exec(page.text as string);
  if (!m?.[1]?.trim()) throw new AgentReachError('Could not find the tweet text on the page (deleted, protected or login-only?)', 'NO_TEXT');

  const created = page.published_at && !Number.isNaN(new Date(page.published_at).getTime()) ? new Date(page.published_at) : (opts.now ?? new Date());
  const parsed = rawPostSchema.safeParse({
    platform: 'x',
    sourceId: ref.id,
    authorHandle: ref.handle,
    url: canonical,
    text: m[1].trim(),
    createdAt: created.toISOString(),
    metrics: {},
  });
  if (!parsed.success) throw new AgentReachError('Tweet data was invalid', 'BAD_DATA');
  return parsed.data;
}

import { execFile } from 'node:child_process';
import { handleFromUrl, rawPostSchema, type RawPost } from '@x-auto/shared';
import { z } from 'zod';

export class AgentReachError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'AgentReachError';
  }
}

/** Thrown when X needs a (re-)login. The collector should alert the owner and skip X. */
export class AgentReachAuthError extends AgentReachError {
  constructor(message: string) {
    super(message, 'AUTH');
    this.name = 'AgentReachAuthError';
  }
}

/** Runs the CLI and returns stdout. Injectable so tests never spawn a process. */
export type RunCli = (args: string[], timeoutMs: number) => Promise<string>;

export const defaultRunCli: RunCli = (args, timeoutMs) =>
  new Promise((resolve, reject) => {
    // execFile with an argument array: scraped data never reaches a shell.
    execFile('agent-reach', args, { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout) => {
      // The CLI prints a JSON envelope even on failure, so prefer stdout when present.
      if (stdout && stdout.trim().startsWith('{')) return resolve(stdout);
      reject(err ?? new Error('agent-reach produced no output'));
    });
  });

const itemSchema = z.object({
  raw: z.object({
    id: z.string().min(1),
    author: z.string().min(1),
    text: z.string(),
    likes: z.number().default(0),
    retweets: z.number().default(0),
    replies: z.number().default(0),
    views: z.union([z.number(), z.string()]).optional(), // number in timelines, string in search
    is_retweet: z.boolean().default(false),
    is_reply: z.boolean().optional(),
    created_at: z.string(),
    url: z.string().url(),
    media_urls: z.array(z.string()).default([]),
  }),
});

const envelopeSchema = z.object({
  ok: z.boolean(),
  items: z.array(z.unknown()).default([]),
  error: z.object({ code: z.string().optional(), message: z.string().optional(), hint: z.string().optional() }).nullable().optional(),
});

/** X returns 429 when the session quota is used up. Retrying only makes it worse, so callers stop. */
const RATE_LIMIT = /\b429\b|rate.?limit/i;

const AUTH_HINT = /log ?in|login|auth|unauthori[sz]ed|sign in|403|401/i;

/** Parse the JSON envelope from `agent-reach twitter tweets`. Invalid items are dropped, not fatal. */
export function parseTweets(stdout: string): RawPost[] {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    throw new AgentReachError('agent-reach output was not valid JSON', 'BAD_OUTPUT');
  }
  const env = envelopeSchema.safeParse(json);
  if (!env.success) throw new AgentReachError('unexpected agent-reach output shape', 'BAD_OUTPUT');

  if (!env.data.ok) {
    const msg = env.data.error?.message ?? 'unknown error';
    if (AUTH_HINT.test(`${msg} ${env.data.error?.hint ?? ''}`)) throw new AgentReachAuthError(msg);
    throw new AgentReachError(msg, env.data.error?.code ?? 'UNKNOWN');
  }

  const posts: RawPost[] = [];
  for (const item of env.data.items) {
    const it = itemSchema.safeParse(item);
    if (!it.success) continue;
    const r = it.data.raw;
    const created = new Date(r.created_at);
    if (Number.isNaN(created.getTime())) continue;
    const parsed = rawPostSchema.safeParse({
      platform: 'x',
      sourceId: r.id,
      authorHandle: r.author,
      url: r.url,
      text: r.text,
      createdAt: created.toISOString(),
      metrics: { likes: r.likes, reposts: r.retweets, replies: r.replies },
      // Media URLs are kept for reference only. They are never downloaded or re-uploaded.
      media: r.media_urls.filter((u) => /^https?:\/\//.test(u)).map((url) => ({ type: 'image' as const, url })),
      // The CLI has no reply flag in some versions; a leading @mention is the reliable signal.
      isReply: r.is_reply ?? /^\s*@\w+/.test(r.text),
      isRepost: r.is_retweet || /^RT @/.test(r.text),
    });
    if (parsed.success) posts.push(parsed.data);
  }
  return posts;
}

export interface FetchXOptions {
  run?: RunCli;
  limit?: number;
  timeoutMs?: number;
  /** ms to wait between profiles; tests pass 0 */
  delayMs?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultDelay = () => 3000 + Math.random() * 7000; // 3-10s jitter between profiles

/**
 * Fetch recent tweets for each profile URL, one at a time with jitter.
 * Each profile fails independently, except auth errors, which stop the loop (every call would fail).
 */
export async function fetchXProfiles(
  profileUrls: string[],
  opts: FetchXOptions = {},
): Promise<{ posts: RawPost[]; errors: string[]; authFailed: boolean; rateLimited?: boolean }> {
  const run = opts.run ?? defaultRunCli;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const delay = opts.delayMs ?? defaultDelay;
  const posts: RawPost[] = [];
  const errors: string[] = [];

  for (let i = 0; i < profileUrls.length; i++) {
    const handle = handleFromUrl(profileUrls[i] as string);
    if (!/^[a-z0-9_]{1,15}$/i.test(handle)) {
      errors.push(`${profileUrls[i]}: not a valid X handle`);
      continue;
    }
    if (i > 0) await sleep(delay());
    try {
      const out = await run(['twitter', 'tweets', handle, '--limit', String(opts.limit ?? 20)], opts.timeoutMs ?? 60_000);
      posts.push(...parseTweets(out));
    } catch (err) {
      if (err instanceof AgentReachAuthError) {
        errors.push(`@${handle}: login required (${err.message})`);
        return { posts, errors, authFailed: true };
      }
      errors.push(`@${handle}: ${(err as Error).message}`);
      if (RATE_LIMIT.test((err as Error).message)) return { posts, errors, authFailed: false, rateLimited: true };
    }
  }
  return { posts, errors, authFailed: false };
}

const HANDLE_RE = /^[a-z0-9_]{1,15}$/i;

/** One X search query for several profiles. `filter:links` limits results to tweets that share a link. */
export function buildSearchQuery(handles: string[], since: Date, requireLinks: boolean): string {
  const parts = [`(${handles.map((h) => `from:${h}`).join(' OR ')})`];
  if (requireLinks) parts.push('filter:links');
  parts.push('-filter:replies', '-filter:retweets', `since:${since.toISOString().slice(0, 10)}`);
  return parts.join(' ');
}

export interface SearchXOptions extends FetchXOptions {
  now?: Date;
  sinceHours?: number;
  requireLinks?: boolean;
  /** profiles per query */
  chunkSize?: number;
}

/** Fetch recent tweets for all profiles with a few search queries instead of one timeline call per profile. */
export async function fetchXSearch(
  profileUrls: string[],
  opts: SearchXOptions = {},
): Promise<{ posts: RawPost[]; errors: string[]; authFailed: boolean; rateLimited?: boolean }> {
  const run = opts.run ?? defaultRunCli;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const delay = opts.delayMs ?? defaultDelay;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.sinceHours ?? 24) * 3_600_000);
  const errors: string[] = [];
  const handles: string[] = [];
  for (const u of profileUrls) {
    const h = handleFromUrl(u);
    if (HANDLE_RE.test(h)) {
      if (!handles.includes(h)) handles.push(h);
    } else errors.push(`${u}: not a valid X handle`);
  }

  const size = opts.chunkSize ?? 10;
  const posts: RawPost[] = [];
  for (let i = 0; i < handles.length; i += size) {
    if (i > 0) await sleep(delay());
    const query = buildSearchQuery(handles.slice(i, i + size), since, opts.requireLinks ?? false);
    try {
      const out = await run(['twitter', 'search', query, '--limit', String(opts.limit ?? 40)], opts.timeoutMs ?? 90_000);
      posts.push(...parseTweets(out));
    } catch (err) {
      if (err instanceof AgentReachAuthError) {
        errors.push(`search: login required (${err.message})`);
        return { posts, errors, authFailed: true };
      }
      errors.push(`search: ${(err as Error).message}`);
      if (RATE_LIMIT.test((err as Error).message)) return { posts, errors, authFailed: false, rateLimited: true };
    }
  }
  return { posts, errors, authFailed: false };
}

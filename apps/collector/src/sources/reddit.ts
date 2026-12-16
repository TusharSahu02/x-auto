import { handleFromUrl, rawPostSchema, type RawPost } from '@x-auto/shared';
import type { Fetcher } from './hackernews.js';

export interface RedditOptions {
  clientId: string;
  clientSecret: string;
  userAgent: string;
  fetch?: Fetcher;
  limit?: number;
  /** Reddit time filter for /top */
  timeFilter?: 'hour' | 'day' | 'week';
}

interface RedditChild {
  data: {
    id: string;
    title: string;
    selftext?: string;
    author: string;
    permalink: string;
    url?: string;
    created_utc: number;
    score: number;
    num_comments: number;
    over_18?: boolean;
    stickied?: boolean;
    is_self?: boolean;
  };
}

async function getToken(o: RedditOptions, f: Fetcher): Promise<string> {
  const basic = Buffer.from(`${o.clientId}:${o.clientSecret}`).toString('base64');
  const res = await f('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'User-Agent': o.userAgent,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`Reddit token request failed: ${res.status}`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error('Reddit token response had no access_token');
  return json.access_token;
}

function toPost(child: RedditChild): RawPost | null {
  const d = child.data;
  if (d.stickied || d.over_18) return null;
  const body = d.is_self && d.selftext ? `\n${d.selftext.slice(0, 500)}` : '';
  const permalink = `https://www.reddit.com${d.permalink}`;
  const parsed = rawPostSchema.safeParse({
    platform: 'reddit',
    sourceId: d.id,
    authorHandle: d.author,
    // external link for link posts (enables cross-source dedupe with HN), permalink for self posts
    url: d.is_self || !d.url ? permalink : d.url,
    text: `${d.title}${body}`,
    createdAt: new Date(d.created_utc * 1000).toISOString(),
    metrics: { score: d.score, replies: d.num_comments },
  });
  return parsed.success ? parsed.data : null;
}

async function fetchListing(path: string, token: string, o: RedditOptions, f: Fetcher): Promise<RawPost[]> {
  const res = await f(`https://oauth.reddit.com${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': o.userAgent },
  });
  if (!res.ok) throw new Error(`Reddit ${path} failed: ${res.status}`);
  const json = (await res.json()) as { data?: { children?: RedditChild[] } };
  return (json.data?.children ?? []).map(toPost).filter((p): p is RawPost => p !== null);
}

/** Official Reddit API (app-only OAuth). Each subreddit/user fails independently. */
export async function fetchReddit(
  o: RedditOptions,
  subreddits: string[],
  userUrls: string[],
): Promise<{ posts: RawPost[]; errors: string[] }> {
  const f = o.fetch ?? fetch;
  const limit = o.limit ?? 25;
  const token = await getToken(o, f);
  const posts: RawPost[] = [];
  const errors: string[] = [];

  const jobs: { label: string; path: string }[] = [
    ...subreddits.map((s) => {
      const name = s.replace(/^\/?r\//, '');
      return { label: `r/${name}`, path: `/r/${name}/top?t=${o.timeFilter ?? 'day'}&limit=${limit}` };
    }),
    ...userUrls.map((u) => {
      const name = handleFromUrl(u);
      return { label: `u/${name}`, path: `/user/${name}/submitted?sort=top&t=${o.timeFilter ?? 'day'}&limit=${limit}` };
    }),
  ];

  for (const job of jobs) {
    try {
      posts.push(...(await fetchListing(job.path, token, o, f)));
    } catch (err) {
      errors.push(`${job.label}: ${(err as Error).message}`);
    }
  }
  return { posts, errors };
}

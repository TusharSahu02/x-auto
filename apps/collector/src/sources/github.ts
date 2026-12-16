import { rawPostSchema, type RawPost } from '@x-auto/shared';
import type { Fetcher } from './hackernews.js';

export interface GithubOptions {
  fetch?: Fetcher;
  token?: string | undefined;
  now?: Date;
  /** look-back window in days for newly created repos */
  days?: number;
  limit?: number;
}

interface GhRepo {
  id: number;
  full_name: string;
  html_url: string;
  description: string | null;
  created_at: string;
  stargazers_count: number;
  forks_count: number;
  owner: { login: string };
}

/** Trending-like: repos created in the last N days, sorted by stars (official search API). */
export async function fetchGithubTrending(opts: GithubOptions = {}): Promise<RawPost[]> {
  const f = opts.fetch ?? fetch;
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.days ?? 7) * 86_400_000).toISOString().slice(0, 10);
  const q = encodeURIComponent(`created:>${since} stars:>20`);
  const url = `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${opts.limit ?? 20}`;

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'x-auto-collector',
  };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;

  const res = await f(url, { headers });
  if (!res.ok) throw new Error(`GitHub search failed: ${res.status}`);
  const body = (await res.json()) as { items?: GhRepo[] };

  const posts: RawPost[] = [];
  for (const r of body.items ?? []) {
    const parsed = rawPostSchema.safeParse({
      platform: 'github',
      sourceId: String(r.id),
      authorHandle: r.owner.login,
      url: r.html_url,
      text: `${r.full_name}: ${r.description ?? ''}`.trim(),
      createdAt: new Date(r.created_at).toISOString(),
      metrics: { score: r.stargazers_count, reposts: r.forks_count },
    });
    if (parsed.success) posts.push(parsed.data);
  }
  return posts;
}

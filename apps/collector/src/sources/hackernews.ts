import { rawPostSchema, type RawPost } from '@x-auto/shared';

export type Fetcher = typeof fetch;

export interface HackerNewsOptions {
  fetch?: Fetcher;
  /** how many top stories to inspect */
  limit?: number;
}

interface HnItem {
  id: number;
  type?: string;
  by?: string;
  title?: string;
  url?: string;
  score?: number;
  descendants?: number;
  time?: number;
  dead?: boolean;
  deleted?: boolean;
}

const BASE = 'https://hacker-news.firebaseio.com/v0';

export async function fetchHackerNews(opts: HackerNewsOptions = {}): Promise<RawPost[]> {
  const f = opts.fetch ?? fetch;
  const limit = opts.limit ?? 40;

  const idsRes = await f(`${BASE}/topstories.json`);
  if (!idsRes.ok) throw new Error(`HN topstories failed: ${idsRes.status}`);
  const ids = ((await idsRes.json()) as number[]).slice(0, limit);

  const posts: RawPost[] = [];
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    const items = await Promise.all(
      chunk.map(async (id) => {
        const r = await f(`${BASE}/item/${id}.json`);
        return r.ok ? ((await r.json()) as HnItem | null) : null;
      }),
    );
    for (const item of items) {
      if (!item || item.type !== 'story' || item.dead || item.deleted || !item.title || !item.time) continue;
      const parsed = rawPostSchema.safeParse({
        platform: 'hn',
        sourceId: String(item.id),
        authorHandle: item.by ?? 'unknown',
        url: item.url ?? `https://news.ycombinator.com/item?id=${item.id}`,
        text: item.title,
        createdAt: new Date(item.time * 1000).toISOString(),
        metrics: { score: item.score ?? 0, replies: item.descendants ?? 0 },
      });
      if (parsed.success) posts.push(parsed.data);
    }
  }
  return posts;
}

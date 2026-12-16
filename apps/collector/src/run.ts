import {
  handleFromUrl,
  rankPosts,
  type Config,
  type RankedPost,
  type RawPost,
} from '@x-auto/shared';
import { dedupePosts, type SeenStore } from './pipeline/dedupe.js';
import { filterPosts } from './pipeline/filter.js';
import { fetchGithubTrending } from './sources/github.js';
import { fetchHackerNews, type Fetcher } from './sources/hackernews.js';
import { fetchReddit } from './sources/reddit.js';
import { fetchXProfiles, type RunCli } from './sources/agentReach.js';

export type SourceName = 'reddit' | 'hn' | 'github' | 'x';

export interface SourceSummary {
  source: SourceName;
  status: 'ok' | 'skipped' | 'failed';
  fetched: number;
  note?: string;
}

export interface RunSummary {
  sources: SourceSummary[];
  fetched: number;
  afterFilter: number;
  afterDedupe: number;
  kept: number;
}

export interface RunDeps {
  store: SeenStore;
  env: Record<string, string | undefined>;
  now?: Date;
  fetch?: Fetcher;
  only?: SourceName | undefined;
  /** override the agent-reach CLI runner (tests) */
  runCli?: RunCli;
  xDelayMs?: () => number;
  log?: { info: (o: object, m?: string) => void; warn: (o: object, m?: string) => void };
}

export interface RunResult {
  ranked: RankedPost[];
  summary: RunSummary;
}

/** One collector run: fetch (each source fails independently) -> filter -> dedupe -> rank -> top N. */
export async function runCollector(cfg: Config, deps: RunDeps): Promise<RunResult> {
  const now = deps.now ?? new Date();
  const log = deps.log;
  const want = (s: SourceName) => !deps.only || deps.only === s;
  const all: RawPost[] = [];
  const sources: SourceSummary[] = [];

  const track = async (source: SourceName, fn: () => Promise<{ posts: RawPost[]; note?: string }>) => {
    try {
      const { posts, note } = await fn();
      all.push(...posts);
      sources.push({ source, status: 'ok', fetched: posts.length, ...(note ? { note } : {}) });
    } catch (err) {
      const note = (err as Error).message;
      log?.warn({ source, err: note }, 'source failed, continuing');
      sources.push({ source, status: 'failed', fetched: 0, note });
    }
  };
  const skip = (source: SourceName, note: string) => {
    log?.info({ source, note }, 'source skipped');
    sources.push({ source, status: 'skipped', fetched: 0, note });
  };

  // Reddit (official API)
  if (want('reddit')) {
    const subs = cfg.sources.subreddits;
    const users = cfg.sources.reddit_users.map((u) => u.url);
    if (subs.length + users.length === 0) {
      skip('reddit', 'no subreddits or users configured');
    } else if (!deps.env.REDDIT_CLIENT_ID || !deps.env.REDDIT_CLIENT_SECRET) {
      skip('reddit', 'REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET not set');
    } else {
      await track('reddit', async () => {
        const { posts, errors } = await fetchReddit(
          {
            clientId: deps.env.REDDIT_CLIENT_ID as string,
            clientSecret: deps.env.REDDIT_CLIENT_SECRET as string,
            userAgent: deps.env.REDDIT_USER_AGENT || 'x-auto/0.1',
            ...(deps.fetch ? { fetch: deps.fetch } : {}),
          },
          subs,
          users,
        );
        return { posts, ...(errors.length ? { note: errors.join('; ') } : {}) };
      });
    }
  }

  // Hacker News
  if (want('hn')) {
    if (!cfg.sources.hackernews) skip('hn', 'disabled in config');
    else await track('hn', async () => ({ posts: await fetchHackerNews(deps.fetch ? { fetch: deps.fetch } : {}) }));
  }

  // GitHub
  if (want('github')) {
    if (!cfg.sources.github_trending) skip('github', 'disabled in config');
    else {
      await track('github', async () => ({
        posts: await fetchGithubTrending({
          token: deps.env.GITHUB_TOKEN,
          now,
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        }),
      }));
    }
  }

  // X via Agent Reach (throwaway account, best-effort: failures never abort the run)
  if (want('x')) {
    const profiles = cfg.sources.x_profiles.map((e) => e.url);
    if (profiles.length === 0) skip('x', 'no x_profiles configured');
    else {
      await track('x', async () => {
        const { posts, errors, authFailed } = await fetchXProfiles(profiles, {
          ...(deps.runCli ? { run: deps.runCli } : {}),
          ...(deps.xDelayMs ? { delayMs: deps.xDelayMs } : {}),
        });
        if (authFailed) throw new Error(`X login required, run: agent-reach login twitter (${errors.join('; ')})`);
        // every profile failed -> report the source as failed, not "ok with 0 posts"
        if (posts.length === 0 && errors.length > 0) throw new Error(errors.join('; '));
        return { posts, ...(errors.length ? { note: errors.join('; ') } : {}) };
      });
    }
  }

  // Per-source overrides keyed by handle
  const minLikesByHandle = new Map<string, number>();
  const weights = new Map<string, number>();
  for (const e of [...cfg.sources.x_profiles, ...cfg.sources.reddit_users]) {
    const h = handleFromUrl(e.url);
    weights.set(h, e.weight);
    if (e.min_likes !== undefined) minLikesByHandle.set(h, e.min_likes);
  }

  const filtered = filterPosts(all, cfg.filters, {
    now,
    minLikesByHandle,
    blocklist: cfg.sources.blocklist,
  });
  // Rank first so that, among near-duplicates, the best-scoring copy survives dedupe.
  const preRanked = rankPosts(filtered, now, (p) => weights.get(p.authorHandle.toLowerCase()) ?? 1);
  const deduped = dedupePosts(
    preRanked.map((r) => r.post),
    deps.store,
  );
  const keep = new Set(deduped);
  const ranked = preRanked.filter((r) => keep.has(r.post)).slice(0, cfg.filters.keep_top_per_run);

  return {
    ranked,
    summary: {
      sources,
      fetched: all.length,
      afterFilter: filtered.length,
      afterDedupe: deduped.length,
      kept: ranked.length,
    },
  };
}

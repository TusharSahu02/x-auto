import {
  normalizeUrl,
  handleFromUrl,
  rankPosts,
  type Config,
  type RankedPost,
  type RawPost,
} from '@x-auto/shared';
import { dedupePosts, type SeenStore } from './pipeline/dedupe.js';
import { filterPosts } from './pipeline/filter.js';
import type { ArchiveStore } from './archive/store.js';
import { fetchGithubTrending } from './sources/github.js';
import { fetchHackerNews, type Fetcher } from './sources/hackernews.js';
import { fetchReddit } from './sources/reddit.js';
import { fetchXProfiles, fetchXSearch, type RunCli } from './sources/agentReach.js';
import { defaultResolver, enrichLinks, type Resolver } from './pipeline/links.js';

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
  /** X posts dropped because they had no external link, or nothing new to share */
  linkGateDropped: number;
  kept: number;
  /** First X search ran the one-time multi-day backfill */
  xBackfill: boolean;
}

export interface RunDeps {
  store: SeenStore;
  env: Record<string, string | undefined>;
  now?: Date;
  fetch?: Fetcher;
  only?: SourceName | undefined;
  /** override the agent-reach CLI runner (tests) */
  runCli?: RunCli;
  /** override the t.co resolver (tests) */
  resolver?: Resolver;
  xDelayMs?: () => number;
  /** stores every fetched post; unseen recent X archive posts also join the candidate pool */
  archive?: ArchiveStore | undefined;
  /** false for dry-run: do not mark the one-time X backfill as done */
  persistState?: boolean | undefined;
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
  let xBackfill = false;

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
    const users = cfg.sources.reddit_users.filter((u) => u.enabled).map((u) => u.url);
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
  if (want('x') && deps.env.DISABLE_AGENT_REACH === 'true') {
    skip('x', 'disabled in serverless runner: Agent Reach requires a separately provisioned authenticated session');
  } else if (want('x')) {
    const profiles = cfg.sources.x_profiles.filter((e) => e.enabled).map((e) => e.url);
    if (profiles.length === 0) skip('x', 'no x_profiles configured');
    else {
      await track('x', async () => {
        const common = {
          ...(deps.runCli ? { run: deps.runCli } : {}),
          ...(deps.xDelayMs ? { delayMs: deps.xDelayMs } : {}),
        };
        const errors: string[] = [];
        let posts: RawPost[] = [];
        if (cfg.sources.x_mode === 'search') {
          xBackfill = deps.store.getMeta('x_backfill_done') === null;
          const sinceHours = xBackfill ? cfg.sources.x_backfill_days * 24 : cfg.sources.x_incremental_hours;
          const r = await fetchXSearch(profiles, {
            ...common,
            now,
            sinceHours,
            requireLinks: cfg.filters.require_link,
            chunkSize: cfg.sources.x_search_chunk_size,
            limit: cfg.sources.x_search_limit,
          });
          if (r.authFailed) throw new Error(`X login required, run: agent-reach login twitter (${r.errors.join('; ')})`);
          if (r.rateLimited) throw new Error(`X rate-limited, not retrying; try again in 15-30 min (${r.errors.join('; ')})`);
          posts = r.posts;
          errors.push(...r.errors);
        }
        if (cfg.sources.x_mode === 'timeline' || (posts.length === 0 && errors.length > 0)) {
          if (errors.length > 0) log?.warn({ errors }, 'X search failed, falling back to profile timelines');
          const r = await fetchXProfiles(profiles, common);
          if (r.authFailed) throw new Error(`X login required, run: agent-reach login twitter (${r.errors.join('; ')})`);
          if (r.rateLimited) throw new Error(`X rate-limited, not retrying; try again in 15-30 min (${r.errors.join('; ')})`);
          posts = r.posts;
          errors.push(...r.errors);
        }
        // every attempt failed -> report the source as failed, not "ok with 0 posts"
        if (posts.length === 0 && errors.length > 0) throw new Error(errors.join('; '));
        // Only a completed, error-free search consumes the one-time backfill.
        if (xBackfill && errors.length === 0 && deps.persistState !== false) deps.store.setMeta('x_backfill_done', now.toISOString());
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

  // Archive every fetched post (including replies/reposts/media for reference), then let unseen recent X
  // archive posts join this run's candidates so a one-time backfill stays usable over incremental runs.
  const fetchedCount = all.length;
  if (deps.archive) {
    deps.archive.upsert(all, now);
    const keys = new Set(all.map((p) => `${p.platform}:${p.sourceId}`));
    const sinceIso = new Date(now.getTime() - cfg.sources.x_backfill_days * 86_400_000).toISOString();
    for (const p of deps.archive.recentSince('x', sinceIso)) {
      const key = `${p.platform}:${p.sourceId}`;
      if (!keys.has(key)) {
        keys.add(key);
        all.push(p);
      }
    }
  }

  const filtered = filterPosts(all, cfg.filters, {
    now,
    minLikesByHandle,
    blocklist: cfg.sources.blocklist,
    ...(cfg.sources.x_mode === 'search' ? { xMaxAgeHours: cfg.sources.x_backfill_days * 24 } : {}),
  });
  // Rank first so that, among near-duplicates, the best-scoring copy survives dedupe.
  const preRanked = rankPosts(filtered, now, (p) => weights.get(p.authorHandle.toLowerCase()) ?? 1);
  const deduped = dedupePosts(
    preRanked.map((r) => r.post),
    deps.store,
  );
  const keep = new Set(deduped);
  let ranked = preRanked.filter((r) => keep.has(r.post)).slice(0, cfg.filters.keep_top_per_run);

  // Link gate (X): resolve t.co links, keep only posts that share something external and new.
  let linkGateDropped = 0;
  if (ranked.some((r) => r.post.platform === 'x')) {
    const enriched = await enrichLinks(
      ranked.filter((r) => r.post.platform === 'x').map((r) => r.post),
      { resolver: deps.resolver ?? defaultResolver, maxLinks: cfg.filters.max_links, blockedDomains: cfg.filters.blocked_link_domains },
    );
    const byId = new Map(enriched.map((p) => [p.sourceId, p]));
    ranked = ranked.map((r) => (r.post.platform === 'x' ? { ...r, post: byId.get(r.post.sourceId) ?? r.post } : r));

    const used = new Set<string>();
    const before = ranked.length;
    ranked = ranked.filter((r) => {
      if (r.post.platform !== 'x') return true;
      const links = (r.post.links ?? []).map(normalizeUrl);
      if (cfg.filters.require_link && links.length === 0) return false;
      // nothing new to share: every link was already posted/seen, or is already used by a better post this run
      if (links.length > 0 && links.every((l) => used.has(l) || deps.store.hasUrl(l))) return false;
      links.forEach((l) => used.add(l));
      return true;
    });
    linkGateDropped = before - ranked.length;
  }

  return {
    ranked,
    summary: {
      sources,
      fetched: fetchedCount,
      afterFilter: filtered.length,
      afterDedupe: deduped.length,
      linkGateDropped,
      kept: ranked.length,
      xBackfill,
    },
  };
}

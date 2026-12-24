import type { Config, RawPost } from '@x-auto/shared';

const MS_PER_HOUR = 3_600_000;
/** GitHub "trending" candidates are repos created in the last 7 days, so they get a wider window. */
const GITHUB_MAX_AGE_HOURS = 24 * 7;

function hasKeyword(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((k) => {
    const kw = k.toLowerCase();
    // short alphanumeric keywords (AI, Go, C) match whole words only to avoid "mail" matching "AI"
    if (/^[a-z0-9+#.]{1,3}$/.test(kw)) {
      const esc = kw.replace(/[.+#]/g, '\\$&');
      return new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`).test(lower);
    }
    return lower.includes(kw);
  });
}

export interface FilterOptions {
  now: Date;
  /** handle (lowercase) -> min likes override from per-source config */
  minLikesByHandle?: Map<string, number>;
  blocklist?: string[];
  /** X posts can come from the archive/backfill, so they may be older than max_age_hours */
  xMaxAgeHours?: number;
}

/** Pure filter: returns only the posts that pass every rule in config.filters. */
export function filterPosts(posts: RawPost[], cfg: Config['filters'], opts: FilterOptions): RawPost[] {
  const blocked = new Set((opts.blocklist ?? []).map((h) => h.replace(/^@/, '').toLowerCase()));

  return posts.filter((p) => {
    if (blocked.has(p.authorHandle.replace(/^@/, '').toLowerCase())) return false;
    if (cfg.skip_replies && p.isReply) return false;
    // cheap pre-gate; the resolved-link gate runs later in run.ts
    if (cfg.require_link && p.platform === 'x' && !/https?:\/\//.test(p.text)) return false;
    if (cfg.skip_reposts && p.isRepost) return false;

    const ageH = (opts.now.getTime() - new Date(p.createdAt).getTime()) / MS_PER_HOUR;
    const maxAge =
      p.platform === 'github'
        ? GITHUB_MAX_AGE_HOURS
        : p.platform === 'x' && opts.xMaxAgeHours !== undefined
          ? opts.xMaxAgeHours
          : cfg.max_age_hours;
    if (ageH > maxAge) return false;

    if (p.platform === 'x') {
      const override = opts.minLikesByHandle?.get(p.authorHandle.toLowerCase());
      if ((p.metrics.likes ?? 0) < (override ?? cfg.min_likes)) return false;
    }
    if (p.platform === 'reddit' && (p.metrics.score ?? 0) < cfg.min_reddit_score) return false;

    if (cfg.keywords_exclude.length > 0 && hasKeyword(p.text, cfg.keywords_exclude)) return false;
    if (cfg.keywords_include.length > 0 && !hasKeyword(p.text, cfg.keywords_include)) return false;

    return true;
  });
}

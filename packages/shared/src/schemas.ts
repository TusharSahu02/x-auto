import { z } from 'zod';
import { tweetLength } from './text.js';

// ---------- Posts ----------
export const platformSchema = z.enum(['x', 'reddit', 'hn', 'github']);

export const rawPostSchema = z.object({
  platform: platformSchema,
  sourceId: z.string().min(1),
  authorHandle: z.string().min(1),
  url: z.string().url(),
  text: z.string(),
  createdAt: z.string().datetime(),
  metrics: z.object({
    likes: z.number().int().nonnegative().optional(),
    reposts: z.number().int().nonnegative().optional(),
    replies: z.number().int().nonnegative().optional(),
    score: z.number().optional(),
  }),
  // For reference only. Source media is never re-uploaded.
  media: z.array(z.object({ type: z.enum(['image', 'video']), url: z.string().url() })).default([]),
  isReply: z.boolean().default(false),
  isRepost: z.boolean().default(false),
  /** Resolved external links shared by the post (X link tweets). Final destinations, tracking stripped. */
  links: z.array(z.string().url()).optional(),
});

export const creditSchema = z.enum(['via_handle', 'link', 'none']);

export const draftPostSchema = z.object({
  platform: platformSchema,
  sourceId: z.string().min(1),
  sourceUrl: z.string().url(),
  sourceHandle: z.string().min(1),
  text: z.string().min(1).refine((t) => tweetLength(t) <= 280, 'tweet exceeds 280 characters (URLs count as 23)'),
  threadParts: z.array(z.string().min(1)).optional(),
  links: z.array(z.string().url()).optional(),
  credit: creditSchema,
  imageB64: z.string().optional(),
  score: z.number(),
  relevance: z.number().min(0).max(10).optional(),
  createdAt: z.string().datetime(),
});

// ---------- Config ----------
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM (24h)');
const imageModeSchema = z.enum(['auto', 'none', 'ask']);

export interface SourceEntry {
  url: string;
  weight: number;
  enabled: boolean;
  instructions?: string | undefined;
  min_likes?: number | undefined;
  image?: z.infer<typeof imageModeSchema> | undefined;
}

/** Accepts a plain URL or an object with per-source overrides. Always normalizes to an object. */
const sourceEntrySchema = z
  .union([
    z.string().url(),
    z.object({
      url: z.string().url(),
      instructions: z.string().optional(),
      weight: z.number().positive().default(1),
      enabled: z.boolean().default(true),
      min_likes: z.number().int().nonnegative().optional(),
      image: imageModeSchema.optional(),
    }),
  ])
  .transform((v): SourceEntry => (typeof v === 'string' ? { url: v, weight: 1, enabled: true } : v));

const sourcesSchema = z.object({
  x_profiles: z.array(sourceEntrySchema).default([]),
  reddit_users: z.array(sourceEntrySchema).default([]),
  subreddits: z.array(z.string().min(1)).default([]),
  hackernews: z.boolean().default(false),
  github_trending: z.boolean().default(false),
  blocklist: z.array(z.string()).default([]),
  /** search = one X search query for all profiles (fewer requests, can pre-filter link tweets); timeline = per-profile */
  x_mode: z.enum(['search', 'timeline']).default('search'),
  /** First successful X search looks back this many days once (stored in the archive) */
  x_backfill_days: z.number().int().min(1).max(30).default(7),
  /** After backfill, X search only looks back this many hours (new posts) */
  x_incremental_hours: z.number().positive().max(24).default(24),
  /** Profiles per combined X search query (fewer queries, less rate-limit risk) */
  x_search_chunk_size: z.number().int().min(1).max(20).default(10),
  /** Max items returned per X search query */
  x_search_limit: z.number().int().min(10).max(200).default(80),
});

const filtersSchema = z.object({
  min_likes: z.number().int().nonnegative().default(0),
  min_reddit_score: z.number().int().nonnegative().default(0),
  max_age_hours: z.number().positive().default(24),
  skip_replies: z.boolean().default(true),
  skip_reposts: z.boolean().default(true),
  languages: z.array(z.string()).default(['en']),
  keywords_include: z.array(z.string()).default([]),
  keywords_exclude: z.array(z.string()).default([]),
  min_relevance: z.number().min(0).max(10).default(6),
  keep_top_per_run: z.number().int().positive().default(12),
  /** X posts must share at least one external link (resolved from t.co); pure-text tweets are dropped */
  require_link: z.boolean().default(false),
  max_links: z.number().int().min(1).max(4).default(3),
  blocked_link_domains: z.array(z.string()).default([]),
});

const rewriteSchema = z.object({
  style_file: z.string().default('style.md'),
  keep_facts: z.boolean().default(true),
  credit: creditSchema.default('via_handle'),
  max_length: z.number().int().positive().max(280).default(280),
  max_similarity_to_source: z.number().min(0).max(1).default(0.6),
  llm: z
    .object({
      provider: z.literal('openai_compatible').default('openai_compatible'),
      temperature: z.number().min(0).max(2).default(0.7),
    })
    .default({}),
});

const imageSchema = z.object({
  mode: imageModeSchema.default('none'),
  type: z.enum(['template_card', 'ai_illustration']).default('template_card'),
  template: z.string().default('default'),
  brand: z
    .object({
      primary: z.string().default('#0F172A'),
      accent: z.string().default('#38BDF8'),
      font: z.string().default('Inter'),
    })
    .default({}),
});

const scheduleSchema = z.object({
  timezone: z.string().default('Asia/Kolkata'),
  scraper_times: z.array(hhmm).min(1).default(['08:00', '13:00', '19:00']),
  drip_every_hours: z.number().int().positive().default(3),
  drip_window: z.tuple([hhmm, hhmm]).default(['09:00', '21:00']),
  roundup_time: hhmm.default('21:30'),
});

const queueSchema = z.object({
  expire_after_hours: z.number().positive().default(24),
  roundup_items: z.number().int().positive().default(5),
  roundup_min_items: z.number().int().positive().default(3),
  exclude_already_posted: z.boolean().default(true),
});

const postingSchema = z.object({
  enabled: z.boolean().default(true),
  // Hard guardrail: nothing is ever posted without an explicit owner approval (Telegram). Auto-post is not supported.
  require_approval: z.literal(true, { message: 'auto-posting is disabled: posting always requires owner approval' }).default(true),
  max_per_day: z.number().int().positive().default(14),
  max_per_month: z.number().int().positive().default(450),
});

export const configSchema = z.object({
  niche: z.string().min(1, 'niche is required'),
  /** who the posts are for; used by the LLM usefulness check. Falls back to niche. */
  audience: z.string().optional(),
  sources: sourcesSchema.default({}),
  filters: filtersSchema.default({}),
  rewrite: rewriteSchema.default({}),
  image: imageSchema.default({}),
  schedule: scheduleSchema.default({}),
  queue: queueSchema.default({}),
  posting: postingSchema.default({}),
});

export type Config = z.infer<typeof configSchema>;
export type RawPost = z.infer<typeof rawPostSchema>;
export type DraftPost = z.infer<typeof draftPostSchema>;
export type Platform = z.infer<typeof platformSchema>;
export type Credit = z.infer<typeof creditSchema>;

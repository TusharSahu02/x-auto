# PRD — x-auto (Tech Content Curation Bot)

Version 1.0 · Owner: Tushar · Timezone: Asia/Kolkata (IST)

## 1. Problem
Staying visible on X in the tech niche requires daily, consistent posting. Finding good posts across Reddit, X and other sources and rewriting them takes hours. We want to automate discovery, rewriting in the owner's voice and scheduled posting, while staying inside platform rules.

## 2. Goals
- G1: Collect relevant tech posts 3x/day from a **customizable watch-list** (owner supplies profile URLs).
- G2: Rewrite each selected post in the owner's style, keeping facts intact, with attribution.
- G3: Optionally attach an original image (template card or AI illustration).
- G4: Publish via the official X API: **drip single tweets** through the day + **one daily roundup thread**.
- G5: Run **24/7 at $0** on free tiers (Cloudflare Workers + D1; collector on owner's PC or Oracle Always Free VM).
- G6: Everything configurable from `config.yaml` without code changes.

## 3. Non-goals (v1)
- No verbatim copying of source posts, no reuse of source images.
- No auto-replying, DMing, liking, following.
- No multi-user / SaaS features. Single owner.
- No LinkedIn/Instagram posting (possible v2).
- No analytics dashboard (v2).

## 4. Users
Single user: the owner, who edits config, approves drafts in Telegram, and monitors via logs.

## 5. Functional requirements

### F1 Config
- Single `config.yaml` validated by zod. See `config.example.yaml`.
- Sections: `sources`, `filters`, `rewrite`, `image`, `schedule`, `queue`, `posting`.
- Watch-list entries accept plain URLs or objects with per-source overrides (`instructions`, `min_likes`, `image`).
- Invalid config fails fast with a readable error.

### F2 Collection (apps/collector)
- Sources:
  - **X profiles** via `agent-reach` CLI (throwaway account, experimental, best-effort).
  - **Reddit** subreddits/users via the official Reddit API (PRAW-equivalent in Node, e.g. `snoowrap`/plain OAuth fetch); Agent Reach as fallback.
  - **Hacker News** (Firebase API), **GitHub Trending/search** (official API) as free fallbacks.
- Runs 3x/day (default 08:00, 13:00, 19:00 IST) via OS cron. Each run is short and exits.
- Space out requests (random 3-10s delay between profiles) and fetch each profile at most once per run.
- Output normalized `RawPost`: `{platform, source_id, author_handle, url, text, created_at, metrics{likes,reposts,replies,score}, media[], is_reply, is_repost}`.
- Each source fails independently (F2 must not abort the run on a single failure).

### F3 Dedupe
- Unique on `(platform, source_id)`. Local SQLite cache in collector; authoritative unique constraint in D1.
- Near-duplicate detection across sources (same URL, or text similarity > 0.8) so the same story isn't queued twice.

### F4 Filter and rank
- Filters from config: `min_likes`, `max_age_hours`, `skip_replies`, `skip_reposts`, `keywords_include`, `keywords_exclude`, language.
- Score: `engagement_score * recency_decay`, where `recency_decay = 1 / (age_hours + 2)^1.5`. Engagement normalizes per platform (likes + 2*reposts + comments for X; score + comments for Reddit).
- Optional LLM relevance score 1-10 against `niche` in config; drop below `min_relevance` (default 6).
- Keep top N per run (default 12).

### F4b Resource-link gate (X-only focus)
- Goal: the account shares **useful links** (tools, repos, sites) the audience will bookmark, not random tweets from watched profiles.
- X reads use one search query for all profiles: `(from:a OR from:b) filter:links -filter:replies -filter:retweets since:DATE` (`sources.x_mode: search`; timeline mode is the fallback).
- t.co links are resolved to final destinations (HEAD, no page download). Internal (x.com/t.co) and blocked domains are dropped; tracking params stripped; max `filters.max_links` kept.
- A post is dropped if it has no external link, or **all** its links were already posted (SQLite) or used by a better post in the same run.
- LLM usefulness check against `audience` (score 1-10, keep `>= min_relevance`): high for a concrete bookmarkable resource; low for chatter, promos, giveaways, personal updates.
- Final tweet = LLM hook line + resolved links + `via @handle`; URLs count 23 characters each toward the 280 limit.

### F5 Rewrite
- Input: `RawPost` + `style.md` + per-source `instructions`.
- Output `DraftPost`: `{text, thread_parts?, credit, image_prompt?, source_ref}`.
- Constraints:
  - <= 280 chars for single tweets (credit counted). Thread parts also <= 280 each.
  - **Fact preservation:** extract numbers, names, URLs from source; a second LLM pass (or regex check) verifies all numbers/names survive. Fail -> retry once -> else reject item.
  - **Anti-copy check:** token-level Jaccard / normalized Levenshtein similarity to source text must be `< 0.6`. Else retry once with "rephrase more", else reject.
  - Attribution per `rewrite.credit`: `via_handle` (default), `link`, `none`.
  - Self-similarity check vs. the owner's last 50 posted items (avoid dup takes).
- Style comes from `style.md`; include 3-5 example posts in the prompt.

### F6 Images (optional per config)
- `image.mode`: `none | auto | ask`.
- `template_card`: render headline/stat onto owner's brand template (Satori -> PNG, 1200x675).
- `ai_illustration`: stylized (not photorealistic people) via configured image provider.
- Never download or re-upload images from source posts.
- Image attaches as media on the drafted tweet via X media upload.

### F7 Queue (Worker + D1)
- Statuses: `pending_approval -> approved -> posted`, or `rejected`, `expired`, `failed`.
- Collector pushes drafts over `POST /api/queue` (bearer-auth, HMAC optional). Idempotent on `(platform, source_id)`.
- Items expire after `queue.expire_after_hours` (default 24).
- Rank order for drip: highest `score` among `approved` (or `pending` if `require_approval: false`).

### F8 Approval (Telegram)
- Worker sends each new draft to the owner's Telegram chat with inline buttons: Approve, Reject, Edit (reply with new text), Regenerate.
- Approval is **mandatory**: there is no auto-approve mode. Unapproved items expire after `expire_after_hours` and are never posted.
- Telegram via webhook on the Worker (no polling).
- Only the configured `TELEGRAM_OWNER_ID` can act. All other senders ignored.

### F9 Drip poster
- Cron Trigger every N hours inside `drip_window` (default every 3h, 09:00-21:00 IST).
- Picks top approved item, posts as a single tweet via official X API; stores `tweet_id`, `posted_at`.
- Enforces daily cap (`posting.max_per_day`, default 14) and X free-tier monthly budget; skips if exceeded.
- On API error: retry with backoff up to 3x; mark `failed` and notify Telegram.

### F10 Daily roundup
- Cron at `roundup_time` (default 21:30 IST).
- Takes the top `roundup_items` (default 5) approved items from the last 24h not already posted as singles (`exclude_already_posted`).
- Posts hook tweet "Top tech of the day" + one reply tweet per item, each with its rewrite and credit; chain via `in_reply_to_tweet_id`.
- Skips if fewer than 3 eligible items.

### F11 Observability
- Collector: structured logs (pino) + per-run summary (fetched / filtered / rewritten / pushed / failed per source).
- Worker: `/api/status` (auth) returns queue counts and last run times; failures pushed to Telegram.

## 6. Non-functional requirements
- **Cost:** $0/month at expected volume.
- **Reliability:** If collector is offline, Worker keeps dripping from existing queue. If Worker is down, collector retries push later (local outbox).
- **Safety:** dry-run default; daily cap enforced server-side; no secrets in repo.
- **Performance:** a collector run finishes in < 10 min for 30 sources.
- **Portability:** collector runs on Linux/macOS/Windows with Node 22 + Python 3 for agent-reach.

## 7. Budget and limits (verify before launch, they change)
- X API free tier: write-only, ~500 posts/month. Plan: ~11 posts/day (5 singles + thread of 6) is about 330/month; hard cap 14/day.
- LLM: 15-30 rewrites/day on a free tier.
- Cloudflare Workers/D1 free tier: far above need.

## 8. Success metrics
- >= 90% of scheduled slots filled with an approved post.
- < 10% of drafts rejected by owner after style tuning.
- 0 account suspensions / strikes on the main account.
- Collector completes >= 95% of scheduled runs.

## 9. Risks and mitigations
| Risk | Mitigation |
|---|---|
| Agent Reach X access breaks or throwaway gets flagged | Fail soft; Reddit/HN/GitHub keep working; low frequency (3x/day); jittered delays; home IP preferred |
| Main X account penalized for spammy content | Rewrite + attribution + similarity gate + daily cap + approval on by default |
| Copyright complaints | No image reuse, no verbatim text, credit always |
| LLM hallucinated facts | Fact-preservation check, approval step |
| X free-tier limits change | Config-driven caps; Worker reads limits from config |
| Session expiry for Agent Reach | Collector detects auth errors, sends Telegram alert to re-login |

## 10. Milestones
1. **M0** Repo scaffold, config + shared types.
2. **M1** Collector: Reddit/HN/GitHub (official APIs), dedupe, filter, rank (dry-run output).
3. **M2** Agent Reach adapter for X profiles (after inspecting real output).
4. **M3** Rewrite engine with style, fact check, anti-copy check.
5. **M4** Worker: D1 schema, queue API, Telegram approval.
6. **M5** Drip poster + X API posting.
7. **M6** Roundup thread.
8. **M7** Images (template cards, then AI option).
9. **M8** Deploy: Worker via wrangler, collector via cron, docs, runbook.

## 11. Open questions
- Which LLM provider first (DeepSeek vs Gemini)? Default: DeepSeek, via an OpenAI-compatible endpoint.
- Image provider for `ai_illustration`? Default: skip in v1, ship template cards only.
- Should the roundup repeat items already posted as singles? Default: no (`exclude_already_posted: true`).
- Where will the collector run: PC or Oracle VM? Affects how the Agent Reach session is stored.

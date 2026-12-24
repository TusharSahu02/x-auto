# TASKS — build order for Claude Code

## M9 — Free serverless deployment (current owner-approved direction)
- [x] Add Cloudflare Worker API and D1 initial schema.
- [x] Add Telegram webhook with owner-only approve/reject/edit/manual-published actions.
- [x] Add immediate deletion for rejected/published drafts and hourly seven-day expiry cleanup.
- [x] Add collector-to-Worker authenticated draft ingestion path.
- [x] Add scheduled GitHub Actions collector workflow (Agent Reach X source disabled on ephemeral runners).
- [x] Add static Cloudflare Pages dashboard and same-origin API proxy.
- [x] Add Worker/Pages deployment workflow and Telegram webhook setup script.
- [x] Add seven-day pruning for collector archive/seen SQLite caches.
- [x] Add serverless deployment runbook and update development memory.
- [x] Install/update workspace lockfile for Wrangler; root/Worker/Pages typechecks, lint and tests pass.
- [x] Local D1 migration and Worker API smoke test (push draft → login → state → reject/delete).
- [ ] Add Worker webhook/retention tests and verify static Pages output.
- [ ] Create D1 database, replace placeholder database ID, configure GitHub secrets/variables.
- [ ] Deploy Worker + Pages, configure Telegram webhook, and test approval flow with owner.
- [ ] Confirm free OpenRouter model availability and run a complete scheduled collector test.

**Retention:** rejected and manually published drafts are deleted immediately; pending/approved/failed content is removed within seven days. D1 Time Travel recovery has a separate seven-day window.

**Publishing:** no automatic X publishing. Owner manually posts and marks published.

---

Tick boxes as you go. One milestone at a time. After each milestone: `npm run typecheck && npm run test`, then summarize.

**Persistent handoff:** Read [DEVELOPMENT_MEMORY.md](DEVELOPMENT_MEMORY.md) before starting work. Keep it updated when product decisions, implementation status, constraints, or next steps change.

## M0 — Scaffold
- [x] `git init`, `.gitignore` (node_modules, .env, *.db, dist, .wrangler, agent-reach session data)
- [x] Root `package.json` with npm workspaces (`apps/*`, `packages/*`), `tsconfig.base.json` (strict, ESM, ES2022)
- [x] ESLint + Prettier + Vitest setup
- [x] `packages/shared`: `types.ts`, zod schemas, `loadConfig(path)` that validates `config.yaml`
- [x] Unit tests for config validation (valid, missing field, bad URL)
- [x] `README.md` quickstart

## M1 — Collector with official APIs (dry-run)
- [x] CLI: `npm run collect -- [--live] [--source reddit|hn|github|x]`
- [x] `sources/reddit.ts` (OAuth app-only token, `top`/`hot` for configured subreddits and users)
- [x] `sources/hackernews.ts` (top/best stories, filter by keywords)
- [x] `sources/github.ts` (trending-like search by stars created recently)
- [x] Normalize to `RawPost`
- [x] `pipeline/dedupe.ts` with SQLite cache
- [x] `pipeline/filter.ts`, `pipeline/rank.ts` (+ unit tests)
- [x] Dry-run prints a ranked table, nothing is pushed
- [x] Run summary log per source

## M2 — Agent Reach (X) adapter
- [x] Check `python3 --version` (default `python` on this machine is 2.7; do not use it)
- [x] Install Agent Reach following its official GitHub install doc only (not PyPI `agent-reach`, which is a different project)
- [x] Log in with the THROWAWAY X account only
- [x] Run `agent-reach channels` and X profile/search commands; **save real outputs** to `apps/collector/test/fixtures/`
- [x] Write parser to `RawPost` against those fixtures (zod-validated)
- [x] `AgentReachAuthError` handling, 60s timeout, 3-10s jitter between profiles
- [x] Fail-soft integration into the collector
- [x] Tests using fixtures (no live calls)

## M2b — Resource-link gate (done)
- [x] Add profiles; X search mode with `filter:links`, fallback to timelines
- [x] Resolve t.co, drop internal/blocked links, strip tracking, cap links, relabel text for the LLM
- [x] Drop posts with nothing new (links seen before or used this run); remember links in SQLite
- [x] Links + credit appended in code; URL-aware 280 budget; reject rewrites containing URLs
- [x] LLM usefulness score against `audience`
- [x] Config rejects `require_approval: false`
- [x] Stop on HTTP 429 (no retries, no fallback)
- [ ] Live verification of the full gate on real accounts (blocked by X rate limit, retry in 15-30 min)

## M4-local — Telegram approval + X posting, local-only (built against fakes)
- [x] SQLite queue (`queue.db`): pending_approval -> approved -> posted, reject/expire/fail; only the bot can approve
- [x] Telegram bot (long-poll): Approve / Reject / edit-by-reply / `/status /queue /pause /resume`; owner-only
- [x] `collect --live`: rewrite, queue, send drafts to Telegram, mark seen. Never posts.
- [x] X client: OAuth 2.0 PKCE (`npm run x-auth`), token refresh + rotation, `POST /2/tweets`
- [x] Drip poster: 09:00-21:00 IST window, every 3h, daily/monthly caps, pause, 429 backoff, retries, failure alerts
- [x] 118 tests (fake Telegram + fake X); docs/SETUP.md
- [ ] LIVE verification: Telegram bot token + owner id, X app + `npm run x-auth`, first real post (owner)
- [ ] Verify X endpoints against current X docs on first live call (`api.x.com/2/tweets`, `/2/oauth2/token`)
- [ ] Daily roundup thread (deferred), image attachments (deferred)

## UI — local dashboard (built)
- [x] Server-rendered dashboard in the bot process: Queue, Add a tweet, Sources, Settings, Style, Controls
- [x] Login token, 127.0.0.1 only, Host/Origin checks, escaped output
- [x] config.yaml editing that keeps comments and validates before writing; per-source `enabled` flag
- [x] Tweet reader via `agent-reach read` (not the X search API); style examples from tweet links
- [x] Bot re-reads config each tick; 147 tests; HTTP smoke test of all pages
- [x] Next.js 16 + Tailwind 4 dashboard (`apps/dashboard`) replacing the legacy UI at 127.0.0.1:3000: Queue, Add a tweet, Sources, Settings, Style, Controls; same auth/config editor
- [x] Text-only scope: images off, originals only (replies/reposts skipped in query and filter), niche rubric for new AI/free tools/web games/GitHub repos
- [x] X backfill once (7 days) into `archive.db`, then 1-day incremental fetch; unseen archive posts feed drafts one run at a time; combined search 10 handles/query
- [ ] Live check in a browser by the owner; "Add a tweet" with a real LLM key
- [ ] Not built: roundup thread, image cards, per-source stats/history

## M3 — Rewrite engine
- [x] `llm/client.ts` interface + OpenAI-compatible provider (DeepSeek default) via env
- [x] `style.md` loader + prompt builder (style, examples, per-source instructions, credit rule, 280-char cap)
- [x] Optional relevance scoring pass (`niche`, `min_relevance`)
- [x] `similarity.ts`: normalized token Jaccard + Levenshtein; reject >= 0.6 vs source
- [x] `factCheck.ts`: extract numbers/names/URLs from source; confirm preserved in rewrite
- [x] Retry-once logic, then reject
- [x] Self-similarity vs owner's last 50 posted items
- [x] Tests with fixture inputs and a fake LLM

## M4 — Worker: queue + approval
- [ ] `apps/worker` with wrangler, D1 binding, `schema.sql`, migration script
- [ ] `POST /api/queue` (bearer auth, zod validation, idempotent insert)
- [ ] `GET /api/status`
- [ ] Telegram webhook: send draft w/ inline buttons (Approve / Reject / Edit / Regenerate), owner-ID check
- [ ] `require_approval` flag handling
- [ ] Collector `push.ts` with local outbox + retry
- [ ] Tests (Miniflare/vitest-pool-workers)

## M5 — Drip poster
- [ ] `XClient` interface + real implementation (OAuth 2.0 PKCE, token refresh) + fake for tests
- [ ] `scripts/x-auth.ts` one-time auth flow
- [ ] `jobs/drip.ts`: window check, daily cap, pick top approved, post, log, mark posted
- [ ] Backoff, `failed` status, Telegram alerts
- [ ] Cron mapping unit test (IST -> UTC)

## M6 — Roundup thread
- [ ] `jobs/roundup.ts`: eligibility, skip if < 3, hook + replies chain
- [ ] Mark items `used_in = 'roundup'`
- [ ] Partial failure handling (if mid-thread failure, log tweet IDs posted so far, alert owner)

## M7 — Images
- [ ] Satori + resvg template card generator (1200x675), brand colors/fonts from config
- [ ] `image.mode` handling (none/auto/ask), Telegram preview for `ask`
- [ ] X media upload in Worker
- [ ] Optional: AI illustration provider interface (stylized only)

## M8 — Deploy and docs
- [ ] `wrangler deploy`, set secrets (`wrangler secret put ...`), set Telegram webhook
- [ ] Collector cron/Task Scheduler setup doc, systemd/pm2 optional
- [ ] Oracle Always Free VM setup guide (optional)
- [ ] Runbook: re-login Agent Reach, rotate tokens, change schedule, raise caps
- [ ] Final end-to-end dry run, then 1-week approval-on trial

## Definition of done (every task)
- Types strict, no `any` without comment
- Tests added or updated, passing
- No secrets in diff
- Docs updated if behavior or config changed
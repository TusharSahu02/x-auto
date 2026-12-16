# TASKS — build order for Claude Code

Tick boxes as you go. One milestone at a time. After each milestone: `npm run typecheck && npm run test`, then summarize.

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
- [ ] Check `python3 --version` (default `python` on this machine is 2.7; do not use it)
- [ ] Install Agent Reach following its official GitHub install doc only (not PyPI `agent-reach`, which is a different project)
- [ ] Log in with the THROWAWAY X account only
- [ ] Run `agent-reach channels` and X profile/search commands; **save real outputs** to `apps/collector/test/fixtures/`
- [ ] Write parser to `RawPost` against those fixtures (zod-validated)
- [ ] `AgentReachAuthError` handling, 60s timeout, 3-10s jitter between profiles
- [ ] Fail-soft integration into the collector
- [ ] Tests using fixtures (no live calls)

## M3 — Rewrite engine
- [ ] `llm/client.ts` interface + OpenAI-compatible provider (DeepSeek default) via env
- [ ] `style.md` loader + prompt builder (style, examples, per-source instructions, credit rule, 280-char cap)
- [ ] Optional relevance scoring pass (`niche`, `min_relevance`)
- [ ] `similarity.ts`: normalized token Jaccard + Levenshtein; reject >= 0.6 vs source
- [ ] `factCheck.ts`: extract numbers/names/URLs from source; confirm preserved in rewrite
- [ ] Retry-once logic, then reject
- [ ] Self-similarity vs owner's last 50 posted items
- [ ] Tests with fixture inputs and a fake LLM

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

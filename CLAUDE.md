# CLAUDE.md — x-auto

Read this file first, every session. Then read `docs/PRD.md`, `docs/ARCHITECTURE.md`, `docs/TASKS.md`.

## What this project is
A tech-content curation bot. Three times a day a **collector** reads posts from a user-defined watch-list (X profiles, Reddit users/subreddits, plus HN/GitHub) using the `agent-reach` CLI and official APIs. Each post is deduped, filtered, **rewritten in the owner's voice** by an LLM, optionally paired with an original image, and pushed into a queue. A **Cloudflare Worker** drips one tweet at a time from the queue and posts a daily roundup thread, via the official X API, after optional Telegram approval.

## Repo layout (monorepo, npm workspaces)
```
apps/collector/   Node+TS. Runs on the owner's PC / Oracle free VM. Scrapes, filters, rewrites, pushes to Worker.
apps/worker/      Cloudflare Worker (TS) + D1. Queue, drip poster, roundup thread, Telegram approval bot.
packages/shared/  Shared TS types, zod schemas, config loader, ranking fns.
docs/             PRD, architecture, tasks, security.
config.example.yaml   Owner-editable config (watch-list, schedule, rewrite, image, posting).
style.md              Owner's writing style guide used in every rewrite prompt.
```

## Hosting decision (2026-12-16): LOCAL-ONLY
No Cloudflare Worker for now. One machine runs: (1) the collector via cron (`npm run collect -- --live`), (2) the long-running bot (`npm run bot`): Telegram long-poll for approvals + the drip poster. State is SQLite (`queue.db`). The Worker/D1 sections of the docs describe a possible later migration, not current work.
Key files: `apps/collector/src/{queue/store,telegram/api,bot/handler,bot/notify,poster,bot,x/client,x/oauth,x-auth}.ts`. See docs/SETUP.md.

## Dashboard
Served by the bot process (`apps/collector/src/ui/*`, plain server-rendered HTML, no build step, no CDN). Enabled by `UI_TOKEN`; binds 127.0.0.1; session cookie HttpOnly + SameSite=Strict; Host/Origin checked; all output HTML-escaped. It edits `config.yaml` through `config-edit.ts` (keeps comments, validates with the full schema before writing; never writes `posting.require_approval`). Manual "Add a tweet" goes through the same rewrite checks and `pending_approval` queue as scraped posts. Do not add an approve-on-add or auto-post path.

## Tech stack
- TypeScript (strict), Node 22, npm workspaces, ESM.
- Collector: `better-sqlite3` for local dedupe cache, `zod`, `yaml`, `pino`, `node-cron` is NOT used (use OS cron / Task Scheduler).
- Worker: Cloudflare Workers, D1 (SQLite), Cron Triggers, `wrangler`. Use `fetch` APIs only, no Node-only modules.
- X posting: official X API v2 with OAuth 2.0 user context (`twitter-api-v2` if it runs on Workers, otherwise raw `fetch`).
- LLM: provider-agnostic interface `LlmClient`; default to a free/cheap provider (DeepSeek or Gemini) via env var config.
- Images: HTML template -> PNG (Satori + resvg), optional AI illustration. Never reuse source images.
- Tests: Vitest.
- Do NOT assume the machine's default `python` is Python 3. Check `python3 --version` before invoking agent-reach.

## Commands (create these as you build)
```
npm run dev:worker      # wrangler dev
npm run collect         # run collector once (dry-run by default; --live to push)
npm run test            # vitest
npm run typecheck       # tsc -b
npm run lint
```

## HARD RULES (never violate)
1. **Never post verbatim copies** of another account's text. Every post goes through the rewrite step and must pass the similarity check (`< 0.6` similarity to source, see PRD F5).
2. **Never reuse images/screenshots from source posts.** Only original generated images or own templates.
3. **Always keep attribution** (`via @handle` or source link) unless config explicitly sets `credit: none` for that source.
4. **Reading and posting use different X accounts.** Agent Reach logs in with a throwaway account only. The owner's main account is touched only by the official X API in the Worker. Never put main-account credentials in the collector.
5. **No secrets in code or git.** Use `.env` (collector) and `wrangler secret` (Worker). Keep `.env.example` current.
6. **Dry-run by default.** Anything that posts or pushes to the live queue needs an explicit `--live` flag or `DRY_RUN=false`.
7. **Never scrape HTML directly** when an official API exists (Reddit, HN, GitHub). Agent Reach is used for X reads and as a fallback only.
8. **Respect the post budget:** max 14 posts/day total, enforced in the Worker, not just the collector.
9. **Fail soft.** If X reads fail, the collector continues with other sources and logs a warning. Only fail the run if all sources fail.
I. **Nothing is ever posted without explicit owner approval on Telegram.** Unapproved items expire and are never posted. `posting.require_approval: false` is rejected by the config schema; do not add a bypass.
12. **Link-share posts only (X).** With `filters.require_link: true`, X posts must share an external link (t.co resolved to its final URL). Pure-text tweets, links to x.com only, blocked domains, and links already posted are dropped. Links are appended by code, never typed by the LLM; the rewrite body must contain no URL.
13. **Do not hammer X.** On HTTP 429 stop immediately (no retry, no fallback). Prefer `sources.x_mode: search` (one query for all profiles). Never run live X reads in tight loops or repeated tests.

## Conventions
- Small modules, pure functions for ranking/filtering/formatting so they're unit-testable.
- Validate all external input (config, CLI output, HTTP bodies) with zod.
- IDs: use the platform's native post ID as `source_id`; unique key is `(platform, source_id)`.
- All times stored in UTC ISO strings; owner-facing schedule is `Asia/Kolkata`. Cloudflare Cron is UTC, so convert (see ARCHITECTURE.md).
- Commit style: Conventional Commits. One task from `docs/TASKS.md` per commit where possible.
- When a task is done, tick it in `docs/TASKS.md`.

## Working agreement
- Build in the order in `docs/TASKS.md`. Do not skip ahead.
- After each milestone: run typecheck + tests, then summarize what changed and what's next.
- If a requirement is ambiguous, check `docs/PRD.md` "Open Questions" first, then ask the owner. Don't guess on anything that posts publicly.
- Agent Reach's CLI output format may differ from what's documented here. First task is to **inspect real output** and write adapters against it, not against assumptions.

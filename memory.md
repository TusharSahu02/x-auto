# memory.md — project tracker (read this at the start of every session)

> Single source of truth for progress. **Update this file in the same commit as the work it describes.**
> Last updated: 2026-12-16 · Branch: `main`

## Overall progress
**Code complete for the local-only X flow; live verification pending** · Estimated overall: ~75% (roundup thread, images, deploy docs deferred)

| # | Milestone | Status | Progress |
|---|---|---|---|
| M0 | Scaffold, shared types, config loader | 🟢 Done | 100% |
| M1 | Collector: Reddit/HN/GitHub, dedupe, filter, rank | 🟢 Done (Reddit/GitHub verified with fakes only; HN verified live) | 100% |
| M2 | Agent Reach (X) adapter | 🟢 Done, verified live on a real profile | 100% |
| M3 | Rewrite engine (style, fact check, anti-copy) | 🟢 Done (tested with fake LLM; not yet run against a real LLM) | 100% |
| M4 | Worker: D1 queue + Telegram approval | ⚪ Not started | 0% |
| M5 | Drip poster + X API | ⚪ Not started | 0% |
| M6 | Daily roundup thread | ⚪ Not started | 0% |
| M7 | Images (template cards) | ⚪ Not started | 0% |
| M8 | Deploy + runbook | ⚪ Not started | 0% |

Legend: ⚪ not started · 🟡 in progress · 🟢 done · 🔴 blocked

## Right now
- **Dashboard built (2026-12-16 ~08:10 IST):** `UI_TOKEN` in `.env`, run `npm run bot`, open http://localhost:3000. Pages: Queue, Add a tweet, Sources, Settings, Style, Controls. 138 tests + real-HTTP smoke test pass; not yet used in a browser or with real keys.
- **Hosting:** local-only. Telegram bot + X OAuth still need the owner's keys (see docs/SETUP.md). LLM = OpenRouter (key set).
- **X read rate limit:** earlier testing triggered 429s; run the scraper at most once per 15+ min (dashboard enforces this).
- **Owner to do:** set UI_TOKEN; paste/fetch style examples (Style page has a one-click button); Telegram token + id; X app + `npm run x-auth`.
- **Deferred:** roundup thread, image cards, long-list threads.

## Blockers / needs from owner
- [ ] `.env`: TELEGRAM_BOT_TOKEN, TELEGRAM_OWNER_ID, X_CLIENT_ID (+secret), LLM_API_KEY. Then `npm run x-auth`.
- [ ] Fill in `style.md` (3–5 real example posts) — needed before M3.
- [ ] Provide X profile URLs for `config.yaml` — needed before M2 testing.
- [x] Agent Reach installed and X timelines working (owner did this 2026-12-16).
- [ ] Reddit app credentials (client id/secret) — needed for M1 live runs.
- [ ] LLM API key (DeepSeek default) — needed for M3.
- [ ] X developer app (OAuth 2.0, write access) — needed for M5.
- [ ] Telegram bot token + owner ID — needed for M4.
- [ ] Cloudflare account — needed for M4 deploy.

## Decisions log
| Date | Decision |
|---|---|
| 2026-12-16 | Monorepo, npm workspaces, TypeScript strict, Node 22 |
| 2026-12-16 | Collector on owner's PC (or Oracle free VM); posting side on Cloudflare Worker + D1 |
| 2026-12-16 | Read X via Agent Reach on throwaway account; post via official X API on main account |
| 2026-12-16 | Rewrite required, attribution default, no source images, dry-run default |
| 2026-12-16 | Posting: drip single tweets (every 3h, 09–21 IST) + daily roundup at 21:30 IST |
| 2026-12-16 | LLM default: DeepSeek via OpenAI-compatible API |
| 2026-12-16 | Guardrails: owner approval mandatory (schema-enforced); X posts must share a new external link; LLM usefulness check vs `audience` |
| 2026-12-16 | Build order: M3/M4 before M2 (M2 needs the owner's throwaway X account) |
| 2026-12-16 | Ranking: log-scaled engagement normalized per platform x recency decay scaled to 0..1; GitHub gets a 7-day age window |
| 2026-12-16 | Credit/attribution line is appended in code, never written by the LLM (so it cannot be dropped or altered) |
| 2026-12-16 | Typecheck via `tsc --noEmit -p tsconfig.json` (root), not `tsc -b` |

## Environment notes
- Default shell Node is v18.13.0 (works for now); Node 22.19.0 is available via nvm — run `nvm use` (`.nvmrc` = 22) before deploy/wrangler work. npm 8.19.3, git 2.48.1. Default `python` is 2.7.18; **use `python3` (3.8.10)**. Agent Reach may need a newer Python — check at M2.
- No Docker available.
- Workspace: `/home/tushar/Tushar/F-Projects/x-auto`

## Known issues / risks
- Tweet reader parses the page heading from `agent-reach read` (jina). If X/jina change that format, Add-a-tweet and style fetch fail with a clear message; fixture: `test/fixtures/x-read.json`.
- Manually added tweets have no engagement numbers (score fixed at 1) and skip the usefulness score by design.
- Dashboard 'Run scraper now' spawns `npm run collect -- --live` from the bot; needs the bot started from the project folder under Node 22.
- X endpoints/scopes (`api.x.com/2/tweets`, `/2/oauth2/token`, `users/me`) are coded from memory of the X API v2 docs and untested live: first real post may need a tweak. Free tier write limits may change.
- `queue.expire_after_hours` (24h) also expires approved-but-unposted items; with a 3h drip, approve only as many as can post in a day (or raise it).
- Bot and collector must both run under Node 22; bot must stay running for approvals to take effect.
- Items rejected or ignored are marked seen, so the same link is never offered twice.
- **List tweets** ("14 repos: 1... 2...") are condensed to the top `max_links` (3) links in a single tweet. A thread for full lists is not built yet.
- t.co resolver (`HEAD`, manual redirect) verified with curl but not yet through the Node code path live (rate limit).
- Search `since:` has day granularity; exact age is enforced by the filter.
- X counts emoji/CJK as 2 chars; `tweetLength` counts UTF-16 units (matches most emoji).
- **Node 22 required everywhere now** (OpenCLI needs >= 20; better-sqlite3 was rebuilt for 22). Default nvm alias is 22, but non-interactive shells may still pick 18: always `nvm use 22` first.
- agent-reach pauses a failing backend for ~2 min (cooldown); don't retry in loops.
- `isReply` for X is a heuristic (text starts with @mention); the CLI exposes no reply flag.
- Quoted tweets / media are not used yet. Source media URLs are kept for reference only, never re-uploaded.
- Rewrite engine has only run against a fake LLM. First real run: add `LLM_API_KEY` to `.env` and run `npm run collect -- --source hn --rewrite`.
- Fact check covers numbers/versions/percentages only (plus anti-copy and recent-duplicate gates). Name/claim drift is caught by the Telegram approval step, not by code.
- Credit line length is counted by raw characters (X counts URLs as 23), so link credits are slightly conservative.
- Reddit and GitHub sources are tested with a fake network only; run once live after adding Reddit credentials.
- `filters.languages` is in config but not enforced yet (needs language detection) — add in M3 with the LLM relevance pass.
- Reddit link posts use the external URL as `url`, so credit links for those point to the article, not the thread (fine for dedupe; revisit in M3).
- Agent Reach CLI output shape is unverified; M2 starts by capturing real fixtures.
- X free-tier limits may change; verify before M5.

## Changelog (newest first)
- 2026-12-16 — Dashboard: `ui/{server,html,addTweet,styleEdit}.ts`, `config-edit.ts` (comment-preserving), `sources/tweetByUrl.ts` (real fixture), source `enabled` flag, queue `list/findByLink/recentTexts`, WAL mode, bot re-reads config. 138 tests.
- 2026-12-16 — Local-only approval + posting: `queue/store`, `telegram/api`, `bot/{handler,notify,render}`, `poster` (dripOnce), `x/{oauth,tokens,client}`, `bot.ts`, `x-auth.ts`, `collect --live` queues to Telegram. Approval is structurally enforced (only `approve()` sets approved; poster reads only approved). docs/SETUP.md.
- 2026-12-16 — M2b: resource-link gate. `pipeline/links.ts` (t.co resolver, cleaning, relabel), `fetchXSearch`, `tweetLength` (URL=23), link-aware budget/credit, `contains_url` reject, usefulness prompt, SeenStore remembers links, schema forbids `require_approval:false`, stop on 429. Search output differs from timeline (`views` is a string, no `is_retweet`).
- 2026-12-16 — M2 done: `sources/agentReach.ts` (execFile arg arrays, handle validation, zod-parsed envelope, auth-error detection, jitter), real fixture `test/fixtures/x-tweets.json`, wired into `runCollector`, X reported failed when all profiles fail. Rebuilt better-sqlite3 for Node 22. Live run OK.
- 2026-12-16 — Owner added 6 example tweet links to `style.md`; added link-only example detection (warns in `--rewrite`). 56 tests pass.
- 2026-12-16 — M3 done: `LlmClient` (OpenAI-compatible, DeepSeek default), prompt builder with injection-safe source block, fact check (numbers), anti-copy gate (<0.6), self-similarity gate, credit appended in code, relevance scoring, `--rewrite` CLI preview. 55 tests pass.
- 2026-12-16 — M1 done: shared text/rank utils, collector filter, SQLite dedupe, Reddit/HN/GitHub sources, `npm run collect` CLI (dry-run). 36 tests pass; typecheck + lint clean. Live HN smoke run OK (40 fetched -> 4 kept).
- 2026-12-16 — M0 done: npm workspaces, strict TS, vitest, eslint, prettier, `@x-auto/shared` (zod schemas, config loader), 7 tests passing.
- 2026-12-16 — Project docs written (PRD, ARCHITECTURE, TASKS, SECURITY, CLAUDE.md), config + style templates.
- 2026-12-16 — `git init`, M0 scaffold started.

## How to update this file
1. After finishing a task: tick it in `docs/TASKS.md`, update the milestone % and "Right now" here.
2. Add a Changelog line. Add any new decision to the Decisions log.
3. Commit docs together with the code (Conventional Commits).

# memory.md — project tracker (read this at the start of every session)

> Single source of truth for progress. **Update this file in the same commit as the work it describes.**
> Last updated: 2026-12-16 · Branch: `main`

## Overall progress
**Milestones done: 3 / 9** (M0, M1, M3 done; M4 next; M2 blocked on owner) · Estimated overall: ~36%

| # | Milestone | Status | Progress |
|---|---|---|---|
| M0 | Scaffold, shared types, config loader | 🟢 Done | 100% |
| M1 | Collector: Reddit/HN/GitHub, dedupe, filter, rank | 🟢 Done (Reddit/GitHub verified with fakes only; HN verified live) | 100% |
| M2 | Agent Reach (X) adapter | ⚪ Not started (blocked on owner: throwaway X account) | 0% |
| M3 | Rewrite engine (style, fact check, anti-copy) | 🟢 Done (tested with fake LLM; not yet run against a real LLM) | 100% |
| M4 | Worker: D1 queue + Telegram approval | ⚪ Not started | 0% |
| M5 | Drip poster + X API | ⚪ Not started | 0% |
| M6 | Daily roundup thread | ⚪ Not started | 0% |
| M7 | Images (template cards) | ⚪ Not started | 0% |
| M8 | Deploy + runbook | ⚪ Not started | 0% |

Legend: ⚪ not started · 🟡 in progress · 🟢 done · 🔴 blocked

## Right now
- **Agent Reach status (2026-12-16 06:50):** v1.6.2 installed, `twitter` channel added (OpenCLI 2.0.3). **Blocker:** OpenCLI needs Node >= 20 but the default shell is Node 18.13 -> `twitter tweets` fails with UPSTREAM_BROKEN. Fix: run under Node 22 (`nvm use 22`, or make it the nvm default). Retry pending (tool has a ~2 min cooldown after a failure).
- `agent-reach read <x.com status url>` works WITHOUT login (web/jina backend) but returns one big messy markdown blob incl. replies; needs a cleaner parser (or use `twitter thread` once login works). Login for timelines (`agent-reach login twitter`) not confirmed done.
- **Owner direction (2026-12-16 06:35 IST):** focus on **Twitter/X only** for now: scrape X, post to X. Reddit/HN/GitHub code stays but is not the priority.
- **Style examples:** `style.md` now has 6 example tweets as links only. The LLM cannot open links and neither can I (X pages are not fetchable), so they teach it nothing yet. Need the tweet text pasted, or fetch via Agent Reach once installed.
- **Agent Reach is NOT installed** on this machine (`agent-reach` not found, no pipx; python3 is 3.8.10, may be too old). Install doc could not be fetched from here; install must follow the official GitHub README.
- **Active task:** M4 — Cloudflare Worker: D1 schema, `POST /api/queue`, Telegram approval, collector push + outbox.
- **Next up:** M5 drip poster (needs X developer app for live use; build against a fake `XClient`). M2 is waiting on the throwaway X account + `agent-reach` install.
- **Order change:** M3 and M4 do not depend on M2, so they go first; M2 follows once the owner provides the X account.

## Blockers / needs from owner
- [ ] Fill in `style.md` (3–5 real example posts) — needed before M3.
- [ ] Provide X profile URLs for `config.yaml` — needed before M2 testing.
- [ ] Create a **throwaway X account** for Agent Reach — needed for M2.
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
| 2026-12-16 | Build order: M3/M4 before M2 (M2 needs the owner's throwaway X account) |
| 2026-12-16 | Ranking: log-scaled engagement normalized per platform x recency decay scaled to 0..1; GitHub gets a 7-day age window |
| 2026-12-16 | Credit/attribution line is appended in code, never written by the LLM (so it cannot be dropped or altered) |
| 2026-12-16 | Typecheck via `tsc --noEmit -p tsconfig.json` (root), not `tsc -b` |

## Environment notes
- Default shell Node is v18.13.0 (works for now); Node 22.19.0 is available via nvm — run `nvm use` (`.nvmrc` = 22) before deploy/wrangler work. npm 8.19.3, git 2.48.1. Default `python` is 2.7.18; **use `python3` (3.8.10)**. Agent Reach may need a newer Python — check at M2.
- No Docker available.
- Workspace: `/home/tushar/Tushar/F-Projects/x-auto`

## Known issues / risks
- Rewrite engine has only run against a fake LLM. First real run: add `LLM_API_KEY` to `.env` and run `npm run collect -- --source hn --rewrite`.
- Fact check covers numbers/versions/percentages only (plus anti-copy and recent-duplicate gates). Name/claim drift is caught by the Telegram approval step, not by code.
- Credit line length is counted by raw characters (X counts URLs as 23), so link credits are slightly conservative.
- Reddit and GitHub sources are tested with a fake network only; run once live after adding Reddit credentials.
- `filters.languages` is in config but not enforced yet (needs language detection) — add in M3 with the LLM relevance pass.
- Reddit link posts use the external URL as `url`, so credit links for those point to the article, not the thread (fine for dedupe; revisit in M3).
- Agent Reach CLI output shape is unverified; M2 starts by capturing real fixtures.
- X free-tier limits may change; verify before M5.

## Changelog (newest first)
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

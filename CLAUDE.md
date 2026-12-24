# CLAUDE.md — x-auto

Read this file first every session. Then read:
1. `docs/DEVELOPMENT_MEMORY.md` — current durable decisions, handoff, guardrails, and planned work.
2. `docs/SERVERLESS_DEPLOYMENT.md` — current target/deployment runbook for the no-VM free architecture.
3. `docs/PRD.md` and `docs/ARCHITECTURE.md` — consult critically; legacy local architecture sections may be stale.
4. `docs/TASKS.md` — current milestone checklist.
5. Relevant setup/security docs before operational or credential changes.

**Source-of-truth rule:** If docs conflict, follow the latest owner-approved decision recorded in `docs/DEVELOPMENT_MEMORY.md` and current implementation. Do not blindly implement stale Worker, D1, automatic-publishing, image, or budget assumptions from older documents. If the conflict affects product behavior and is not resolved, ask the owner.

## What this project is

A personal AI-assisted tech-content discovery and drafting workflow for an X/Twitter account. It finds useful tech, AI, GitHub repositories, free AI tools/models, open-source projects, and developer resources; filters/ranks them; creates original drafts in the owner's voice; and sends them to Telegram for human review.

The goal is useful, human-controlled curation—not an unattended posting bot.

## Current product requirements

### Discovery
- Sources represented in the project include X/Agent Reach, Reddit, Hacker News, and GitHub. Verify adapters and config before changing them.
- Aim for **25–40 quality candidates** when enough exist. This is not a quota; never pad with weak, stale, duplicate, or low-value items.
- Preserve source links/context and factual traceability.
- Avoid replies/reposts and duplicates unless there is meaningful new information.

### AI writing
- The AI decides whether each item is a **single post or a thread**. Do not force all content into threads.
- Threads need a strong hook, connected progression, useful details, and a satisfying ending. No filler.
- Every individual post/thread part must fit X Free's **280 weighted-character limit**.
- Use X/twitter-text-compatible counting (URL normalization and Unicode/emoji weighting); never rely on JavaScript `.length`.
- Preserve factual details. Do not invent features, metrics, prices, release dates, or claims.
- Keep attribution/source links according to the current resource-link and rewrite rules.
- Validate every generated part and every user edit before queueing/approval.

### Telegram
- Telegram is the owner's approval, edit, and reject interface.
- Make the single/thread format obvious. For threads, show all ordered parts and per-part weighted character counts.
- Keep previews within Telegram message-size constraints.
- Verify Telegram Bot API limits before implementing copy buttons. Support practical copying of individual parts and the full thread.
- All state-changing bot actions must remain owner-only.

### Publishing — critical current decision
- The owner wants **zero X API posting charges**.
- Current intended workflow: automate discovery, drafting, ranking, and Telegram review; the owner manually copies/pastes and publishes on X (or uses X's native scheduler), then marks the item manually published.
- Approval must **not** automatically call the X posting API in manual mode.
- Deployed workflow is manual-only: approve in Telegram/dashboard, copy/paste to X, then mark published. Mark-published deletes the draft content from D1 immediately.
- Reject deletes the D1 draft immediately. Pending/approved content expires after seven days; Worker cron deletes expired records and attempts to remove Telegram previews.
- Source archive and seen-state cache are pruned to seven days on each collector run. D1 Time Travel may retain recoverable copies for its separate seven-day recovery window.
- Do not resume the existing poster, send test posts, or enable any automatic publishing unless the owner explicitly changes this decision.
- Do not use browser automation to bypass X API charges or platform restrictions.
- Previous X API posting returned HTTP 402 (credits depleted); the poster was paused. Verify runtime/config state before touching publishing code.

## Current architecture and repo layout

The owner has approved a **free, no-VM serverless deployment**. Its implementation is in progress; use `docs/SERVERLESS_DEPLOYMENT.md` as the deployment source of truth.

```
apps/collector/       Node + TypeScript scheduled collector and rewrite pipeline
apps/worker/          Cloudflare Worker API, Telegram webhook, D1 queue and retention
apps/dashboard-pages/ Static Cloudflare Pages dashboard + same-origin API proxy
apps/dashboard/       Existing Next.js local dashboard (legacy/local development)
packages/shared/  Shared TypeScript types, Zod schemas, config and text helpers
docs/             Product, architecture, setup, security, tasks, handoff
```

- Node.js 22, TypeScript strict mode, ESM, npm workspaces.
- Cloudflare D1 is authoritative for deployed queue and approval state. SQLite source/seen caches are temporary collector-run caches and are pruned to seven days.
- GitHub Actions runs the collector on ephemeral Node 22 runners. Never rely on a process or local filesystem persisting between runs.
- Cloudflare Pages serves the static dashboard; Pages Functions proxies `/api/*` to the Worker so session cookies remain same-origin.
- Telegram uses a webhook in deployed mode. Do not start the local long-poll bot with the same token while the webhook is active.
- The existing Next.js dashboard and SQLite bot remain for local development/legacy use until their responsibilities are fully migrated.
- One D1 database is sufficient for structured queue/state. Do not store images or binary media in D1.
- The dashboard edits config with validation. Do not add approval bypasses or auto-post paths.
- Images are currently out of scope/text-only (`image.mode: none`). Do not reintroduce image downloading or uploading without an explicit product decision.
- Never reintroduce the legacy X poster into the deployed Worker or scheduled workflow.

## Important implementation guidance

### Queue and schema changes
- Inspect current types, Zod schemas, SQLite schema, and callers before editing.
- Use additive, backward-compatible SQLite migrations (introspect columns, then `ALTER TABLE` as needed).
- Existing queue/archive databases are user data. Never delete/recreate them to apply schema changes.
- Preserve legacy rows and current queue behavior.
- If adding threads, persist ordered thread parts explicitly; do not silently flatten a thread into one text field.
- If adding manual-publish status, ensure it does not call the X API and remains distinguishable in queue/dashboard state.

### Thread generation and character limits
- Inspect the current shared `tweetLength` helper first.
- Prefer a compatible, maintained twitter-text implementation where appropriate.
- Apply weighted counting to AI output, every thread part, and Telegram edits.
- Repair/retry or reject over-limit content before it enters the approval queue.
- Test URLs, emoji, CJK, punctuation, and boundary values around 280.

### Candidate pipeline
Trace all caps before tuning: source fetch limits, filtering, dedupe, ranking, rewrite limits, queue limits, and Telegram dispatch. Target up to 25–40 strong candidates without weakening relevance gates or flooding Telegram.

### Telegram API
- Telegram long polling previously hit HTTP 409 when multiple bot instances ran. The code includes single-instance/conflict handling; do not start a second polling process.
- Do not bypass owner-ID checks.
- Respect Telegram message and inline-button limits. Test chunking and callback payload handling.
- Never send secrets or sensitive local configuration in Telegram previews/logs.

### External sources and rate limits
- Agent Reach output and auth can change. Inspect actual CLI output/fixtures before changing parsers.
- Check `python3 --version`; never assume `python` points to Python 3.
- Fail softly when one source fails; continue with other sources.
- Respect rate limits. On X HTTP 429, stop the affected X read flow rather than hammering/retrying in a tight loop.
- Use official APIs where available; do not scrape HTML where an official API exists.

## Security and account rules

1. Never commit, print, or log secrets. Keep `.env`, OAuth token files, Agent Reach sessions, local config, and SQLite DBs out of git. Keep `.env.example` current with placeholders only.
2. Never ask the owner to paste API keys/tokens into chat. Use local environment configuration.
3. Validate external input (config, CLI output, HTTP bodies, Telegram updates) with Zod or equivalent.
4. Telegram state-changing actions are owner-only.
5. Preserve the required human approval gate. Never add auto-approval.
6. Keep Agent Reach's X read session separate from any owner-account credentials. Do not move main-account secrets into the collector unnecessarily.
7. Do not make live X/Telegram calls during tests. Use fakes/fixtures.
8. Clearly distinguish unit/integration test results from live-account verification.

## Git and workspace safety — mandatory

The worktree has previously contained many uncommitted user changes and untracked project files.

- Run `git status --short` before making changes.
- Preserve all modified, staged, and untracked user work.
- Never run `git reset`, `git clean`, destructive checkout/restore commands, or other commands that discard user changes.
- Do not overwrite files wholesale if targeted edits are sufficient.
- Do not stage or commit unless the owner explicitly asks.
- Do not remove files/folders just because they appear unused; verify references and ask if removal could discard user work.

## Commands and verification

Use Node 22:
```bash
nvm use 22
```

Inspect root `package.json` for the actual scripts before running them. Common checks:
```bash
npm run typecheck
npm run worker:typecheck
npm run pages:typecheck
npm test
npm run lint
npm run dashboard:build
```

Run relevant focused tests during development, then the full applicable suite. Never claim a command passed unless it was actually run and its result observed. Do not run live posting tests.

## Working agreement

- Work one focused task at a time. Follow `docs/TASKS.md`, while respecting newer decisions in `docs/DEVELOPMENT_MEMORY.md`.
- Before implementation, inspect the existing code and current git status. Avoid assumptions based on old documentation.
- Prefer small, testable modules and minimal diffs.
- After behavior/schema/config changes, update relevant docs and `docs/DEVELOPMENT_MEMORY.md`.
- Keep the memory file accurate: distinguish **implemented and verified**, **implemented but not live-verified**, and **planned/not implemented**.
- After a task, report what changed, files touched, checks actually run, remaining risks, and the next step.
- Do not commit unless explicitly requested.
- If a requirement is ambiguous and affects public posting, account safety, data migration, or costs, ask the owner before proceeding.

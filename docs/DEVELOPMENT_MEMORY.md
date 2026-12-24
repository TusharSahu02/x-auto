# Development Memory & Handoff

> Living context for future development sessions and coding agents. Update this file whenever product decisions, architecture, implementation status, operational constraints, or next steps change.
>
> Last updated: 2026-12-24

## 1. Project purpose

**x-auto** is a personal AI-assisted tech-content discovery and drafting workflow for an X/Twitter account. It discovers useful items across technology, AI, GitHub repositories, free AI tools/models, open source, and developer resources; filters and ranks them; creates original drafts in the owner's voice; and sends them to Telegram for human review.

The goal is useful, human-controlled curation—not an unattended spam bot.

## 2. Product decisions (current requirements)

### Discovery and candidate volume
- Cover tech, AI, GitHub repositories, free AI tools/models, open source, and useful developer resources.
- Prefer timely, useful, verifiable items over volume.
- Aim for **25–40 quality candidates** when enough exist. This is not a quota. Never pad with weak or duplicate content.
- Keep source links/context so claims can be checked.
- Avoid reposts/replies and near-duplicates unless there is meaningful new information.

### AI writing format
- **AI decides whether each item is a single post or a thread.**
- Do not force every item into a thread.
- Threads need a strong opening, logical progression, useful details, and a satisfying ending. No filler.
- Every part must fit X Free's **280 weighted-character limit**.
- Use X/twitter-text-compatible counting: URLs count as 23 and Unicode/emoji weighting matters. Never rely on JavaScript `.length`.
- Preserve source facts and links. Never invent features, metrics, pricing, release dates, or claims.
- Telegram should label parts in order (e.g. 1/3) and show each part's character count.
- Provide a practical way to copy individual parts and the full thread. Check Telegram Bot API copy-button constraints; full-thread text may exceed button limits.

### Telegram review
Telegram is the human approval/edit/reject interface. Each preview should make clear the topic, category, source/link, usefulness, single/thread format, and—if a thread—the complete ordered parts and their counts.

A requirement in this document does **not** mean it is already implemented.

### Publishing: zero-cost manual mode
- The owner does not want X API posting charges.
- Automate discovery, drafting, ranking, and Telegram review.
- Final publishing should be manual: copy from Telegram, paste/publish (or use X's native scheduler), then mark the item manually published in the app.
- Approval must not automatically trigger an X API post in manual mode.
- Do not use browser automation to bypass X API charges or platform restrictions.
- Keep existing poster code isolated and safely paused unless the owner explicitly changes this decision.

## 3. Technical shape

Workspace: `x-auto` | Branch: `main` | Runtime: Node.js 22 | Package manager: npm workspaces.

- `apps/collector`: source collection, normalization, filtering/ranking, AI rewrite. Scheduled deployment runs it on GitHub Actions.
- `apps/worker`: Cloudflare Worker API, Telegram webhook, D1 queue, dashboard API and retention cleanup.
- `apps/dashboard-pages`: static dashboard for Cloudflare Pages, with a same-origin Pages Function proxy to the Worker API.
- `apps/dashboard`: existing Next.js dashboard retained for local/legacy use.
- `packages/shared`: shared types, schemas, and helpers.
- `config.example.yaml`, `.env.example`: configuration templates.
- `docs/`: product, architecture, setup, task, security, and handoff documentation.

Sources represented in the codebase include GitHub, Hacker News, Reddit, and X/Agent Reach. Verify current adapters/config before changing source behavior.

Local development still uses SQLite. The new deployed queue is D1-backed. The collector's SQLite archive/seen cache is short-lived and pruned to seven days; it is not the authoritative queue.

### Approved no-VM serverless architecture (implementation in progress)
- GitHub Actions: scheduled Node 22 collector and OpenRouter rewrite; no persistent VM.
- Cloudflare Worker: draft ingestion API, Telegram webhook, dashboard API and hourly cleanup.
- Cloudflare D1: one database for queue, approvals, source identifiers, small metadata and run records.
- Cloudflare Pages: static dashboard in `apps/dashboard-pages`, with `/api/*` proxied to Worker through Pages Functions.
- OpenRouter: configured through OpenAI-compatible `LLM_BASE_URL`; use a currently available `:free` model only. Do not configure paid fallback.
- Telegram: webhook in deployed mode; owner-only approval/reject/edit and mark-published.
- X: manual publishing only. No X API writes or browser automation.

### Seven-day retention policy
- New D1 drafts have a seven-day expiry.
- Reject and mark-published delete the D1 row immediately.
- Hourly Worker cleanup deletes expired and over-age queue records and tries to delete their Telegram preview messages.
- Collector archive and seen caches prune rows older than seven days each run.
- D1 Time Travel has a separate seven-day recovery window; active-table deletion is immediate, but recovery snapshots may retain data during that window.

## 4. Operational and safety guardrails

- Never expose, request, commit, or log secrets. Do not ask the owner to paste API keys or OAuth tokens into chat.
- Keep `.env`, token files, session data, SQLite databases, and local config out of git.
- Telegram actions must remain owner-only and validate the configured owner ID.
- Preserve human approval as a required gate.
- Do not resume the X poster or send test posts unless the owner explicitly asks.
- A previous X API attempt returned HTTP 402 (credits depleted). The poster was paused and approved drafts were intended to remain preserved. Re-check runtime/config state before any posting-related change.
- Telegram long polling previously encountered a 409 conflict when multiple bot processes ran. Single-instance lock/conflict handling was added; do not start a second polling process.
- Agent Reach can be rate-limited. Fail softly, respect limits, and avoid repeated blocked X requests.
- Distinguish mocked/unit-test verification from live-account verification.

## 5. Implementation notes for future changes

### Queue and threads
Previously inspected queue code persisted a single `text` value and `links`; thread-part persistence was not confirmed. Before implementing threads:
1. Inspect current `QueueItem`, `DraftPost`, schemas, queue store, and SQLite table.
2. Add a safe migration (e.g. nullable JSON `thread_parts`) via table introspection and `ALTER TABLE`.
3. Keep legacy rows readable as single-post drafts.
4. Add explicit operations to update thread parts and mark manually published.
5. Test migration and legacy-row behavior.

### Character limits
- Inspect the existing shared `tweetLength` helper before changing it.
- Prefer a maintained X/twitter-text-compatible implementation if compatible with this project.
- Apply weighted counting to AI output, every thread part, and Telegram edits.
- Repair/retry or reject over-limit output before it enters the approval queue.

### Telegram rendering and copy
- Telegram messages have a size limit; do not send an unbounded thread as one message.
- Consider one message per part or safe chunking.
- Verify Bot API `copy_text` limits before adding buttons. If full-thread copy cannot fit, provide per-part copy plus a formatted full-thread message that can be selected/copied.

### Candidate volume
Trace every cap before tuning: source fetch limits, filters, dedupe, ranking, rewrite limits, queue limits, and Telegram dispatch. Aim for up to 25–40 strong candidates without weakening relevance gates or flooding Telegram.

## 6. Serverless implementation status

Implemented in the working tree and locally verified (not yet deployed to the owner's Cloudflare/GitHub accounts):
1. Added Cloudflare Worker app, D1 migration schema, webhook/API routes, owner checks, manual publishing actions and hourly retention cleanup.
2. Added collector-to-Worker authenticated draft push path; local Telegram/SQLite queue remains as a local-development fallback.
3. Added GitHub Actions collector schedule and Cloudflare Worker/Pages deployment workflow.
4. Added static Cloudflare Pages dashboard with login, queue review, editing, copy, approval, manual-published action and same-origin API proxy.
5. Added seven-day pruning to local archive and seen caches.
6. Added deployment runbook and Telegram webhook setup script.

Verification completed on Node 22:
- `npm run typecheck` — passed.
- `npm run worker:typecheck` — passed.
- `npm run pages:typecheck` — passed.
- `npm test` — 149 tests passed across 14 files.
- `npm run lint` — passed.
- `npm run dashboard:build` — passed for the existing local Next.js dashboard.
- `npx wrangler deploy --dry-run --config apps/worker/wrangler.toml` — passed.
- Local D1 migration applied successfully. Local Worker API smoke tests covered draft ingestion, dashboard login/state, reject/delete, approve and mark-published/delete.

Not yet verified / remaining:
- Add automated Worker webhook and seven-day retention tests; local smoke tests do not replace these.
- Create the real Cloudflare D1 database and replace the placeholder database ID in `apps/worker/wrangler.toml`.
- Configure GitHub secrets/variables, deploy Worker and Pages, configure Telegram webhook, and test with the owner account.
- Confirm the current OpenRouter free model ID and provider availability.
- Agent Reach X source is deliberately disabled in the GitHub-hosted runner because its interactive authenticated session is not provisioned there; Reddit/HN/GitHub remain the scheduled sources.
- The existing Next.js local dashboard is not the deployed Pages app. `apps/dashboard-pages` is the static deployment UI.

## 7. Earlier agreed content-format work (planned unless confirmed by code/tests)

The owner agreed AI should choose single vs thread. Treat these as **planned until code and tests prove otherwise**:

1. Inspect rewrite prompt/output parsing, shared schemas, queue store, Telegram renderer/handler, collector limits, and character-count helper.
2. Extend the draft model with format and ordered thread parts while preserving existing single-text drafts.
3. Prompt AI to choose format based on content; validate structure and factual fidelity.
4. Enforce 280 weighted characters per part; repair/retry or reject invalid output.
5. Persist thread parts using a non-destructive SQLite migration.
6. Render Telegram previews with ordered parts, counts, and useful copy/edit/approve/reject actions.
7. Implement manual-publish mode so approval does not trigger paid X API posting; add a manual “Mark Published” action.
8. Tune candidate intake toward 25–40 quality candidates without padding.
9. Add/update tests; run typecheck, lint, tests, and dashboard build.
10. Update this file and the relevant README/TASKS/setup docs to reflect actual implementation.

Never report a planned item as complete before implementation and verification.

## 8. Git/worktree handling — critical

At file creation time, the worktree already contained substantial user changes. Observed modified files included root config/docs, collector bot/handler/index/pipeline/poster/queue/run/source/Telegram files, collector tests, shared schemas, and docs. Untracked content included `.serena/`, collector archive code/tests, and `apps/dashboard/`. SQLite WAL/SHM sidecar files appeared deleted. This is a snapshot, not a guarantee of current status.

**Before every task run `git status --short`.** Preserve all modifications and untracked files. Never run `git reset`, `git clean`, destructive checkout/restore commands, or overwrite user work. Do not stage or commit unless explicitly asked.

## 9. Verification workflow

Use Node 22:
```bash
nvm use 22
```

After focused changes, inspect `package.json` and run the scripts that actually exist. Expected checks may include:
```bash
npm run typecheck
npm run worker:typecheck
npm run pages:typecheck
npm test
npm run lint
npm run dashboard:build
```

In every handoff report what changed, files touched, checks run and actual results, and what remains unverified (especially live X/Telegram behavior).

## 10. Documentation map

- `README.md`: overview and quickstart.
- `CLAUDE.md`: coding-agent operating instructions.
- `docs/PRD.md`: product requirements.
- `docs/ARCHITECTURE.md`: architecture and data flow.
- `docs/TASKS.md`: milestone checklist.
- `docs/SETUP.md`: local setup and operations.
- `docs/SERVERLESS_DEPLOYMENT.md`: no-VM deployment architecture, setup, secrets and retention.
- `docs/SECURITY_AND_COMPLIANCE.md`: secrets, accounts, and content safety.
- **`docs/DEVELOPMENT_MEMORY.md` (this file):** durable decisions, handoff context, guardrails, and next planned work.

When a decision changes, update the relevant source-of-truth document and this handoff file. Keep completed and planned work clearly separated.

# Free serverless deployment

This is the supported no-VM deployment path. It keeps discovery and AI drafting on GitHub-hosted runners, uses one Cloudflare D1 database for the approval queue, runs Telegram and dashboard APIs in a Worker, and serves a static dashboard from Cloudflare Pages.

## Architecture

```text
GitHub Actions (scheduled Node 22 collector)
  ├─ Reddit / Hacker News / GitHub source collection
  ├─ filtering, ranking and OpenRouter rewrite
  ├─ short-lived SQLite cache restored from Actions cache
  └─ POST drafts ───────────────────────────────────┐
                                                    ▼
Cloudflare Worker API ── Cloudflare D1 (one database)
  ├─ Telegram webhook                              │
  ├─ dashboard API ◄── Pages Functions proxy       │
  ├─ approve / reject / edit / mark published      │
  └─ hourly expiry + cleanup ──────────────────────┘
                                                    │
Cloudflare Pages static dashboard ─────────────────┘

Telegram approval → manual copy/paste on X → Mark published → immediate content deletion
```

There is no X publishing API call in this deployment. Approval never publishes automatically.

## Is one D1 database sufficient?

Yes. The `x-auto` database stores queue items, thread-part JSON and source identifiers used to prevent a draft from re-entering the queue for seven days. The schema reserves small metadata/run-log tables for future health reporting; the current collector does not depend on them. It does not store images or media blobs. Current D1 Free limits include 500 MB per database, 5 GB account-wide storage, 5 million rows read/day and 100,000 rows written/day. D1 rejects further queries after a daily quota is reached until reset; monitor usage in Cloudflare. See [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/) and [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## Seven-day retention and deletion

- New queue rows receive a hard-coded seven-day `expires_at`, independent of the local config's shorter expiry setting.
- Reject: delete the D1 row immediately.
- Mark published: delete the D1 row immediately. This is a manual confirmation; no X API call is made.
- Expire: hourly Worker cron deletes expired rows and attempts to remove their Telegram preview messages.
- Pending/approved/failed rows are deleted no later than seven days after creation/expiry.
- Source archive and seen-state SQLite caches are pruned on every collector run to seven days. GitHub Actions cache is only a convenience for preserving that short-lived local cache between ephemeral runners; D1 is authoritative for queued drafts and approvals.
- D1 Free Time Travel provides a seven-day recovery window. Deletion from active tables is immediate, but a deleted row may remain recoverable through that backup window. Do not treat this as cryptographic erasure.

## One-time Cloudflare setup

1. Create a Cloudflare account and an API token with Workers Scripts edit, D1 edit and Pages edit permissions.
2. Create the D1 database:

   ```bash
   npx wrangler d1 create x-auto
   ```

3. Copy the returned `database_id` into `apps/worker/wrangler.toml`, replacing `REPLACE_WITH_D1_DATABASE_ID`.
4. The deployment workflow creates the Pages project `x-auto-dashboard` on its first run if it does not exist.
5. Configure GitHub repository secrets listed below.
6. Push to `main` or run **Deploy serverless application** manually. The workflow applies D1 migrations, deploys the Worker, sets its secrets, sets the Pages `API_ORIGIN` secret, and deploys Pages.
7. Set the Telegram webhook once from a trusted local shell after the Worker has deployed:

   ```bash
   TELEGRAM_BOT_TOKEN='...' \
   SERVERLESS_API_URL='https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev' \
   TELEGRAM_WEBHOOK_SECRET='...' \
   node scripts/set-telegram-webhook.mjs
   ```

   Generate the webhook secret as URL-safe hex (for example, `openssl rand -hex 32`). Use long, distinct random values for `SERVERLESS_API_TOKEN`, `DASHBOARD_SECRET` and `SESSION_SECRET` as well.

8. Visit the Pages URL and sign in with the value configured as `DASHBOARD_SECRET`.

## GitHub repository secrets and variables

Required **secrets**:

| Secret | Purpose |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account |
| `CLOUDFLARE_API_TOKEN` | Deploy Worker, D1 migrations and Pages |
| `SERVERLESS_API_URL` | Worker base URL, e.g. `https://x-auto-api.<subdomain>.workers.dev` |
| `SERVERLESS_API_TOKEN` | Authenticates collector-to-Worker draft ingestion |
| `TELEGRAM_BOT_TOKEN` | Bot token |
| `TELEGRAM_OWNER_ID` | Numeric Telegram user ID allowed to act |
| `TELEGRAM_WEBHOOK_SECRET` | Telegram webhook path and secret header |
| `DASHBOARD_SECRET` | Dashboard login token (use a long random value) |
| `SESSION_SECRET` | Separate long random value used to sign dashboard sessions |
| `GH_ACTIONS_TOKEN` | Fine-grained token scoped to this repo with Actions: Read and write; lets the dashboard trigger collector runs |
| `LLM_API_KEY` | OpenRouter API key |
| `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` | Optional Reddit source credentials |

`GH_ACTIONS_TOKEN` is a fine-grained personal access token scoped to this repository with **Actions: Read and write** permission. The Worker uses it only to dispatch the collector workflow from the dashboard. GitHub Actions separately provides `GITHUB_TOKEN` to workflow jobs.

Optional **repository variables**:

| Variable | Suggested value |
|---|---|
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` |
| `LLM_MODEL` | `openrouter/free` or a currently available OpenRouter `:free` model ID |

Free model IDs and provider availability change. Select a currently available free model in OpenRouter; do not assume a particular model has permanent free availability. No paid fallback is configured.

## Scheduled collection

`.github/workflows/collect.yml` runs at 08:00, 13:00, 17:00 and 21:00 India time (GitHub schedules use UTC). It can also be started from the dashboard using **Fetch new drafts**, or manually from the Actions tab. Scheduled runs can be delayed by GitHub. The workflow serializes collector runs to avoid cache races.

The hosted runner has no pre-authenticated Agent Reach browser/CLI session. Therefore the workflow deliberately disables the X/Agent Reach source and collects from the configured Reddit, Hacker News and GitHub sources. Do not add browser automation or store a personal X session in a workflow artifact as a workaround. A future supported X source needs an API-compliant, non-interactive integration.

## Local development

```bash
npm ci
npm run worker:dev
```

For a local D1 database:

```bash
npm run worker:db:local
```

Copy `apps/worker/.dev.vars.example` to `apps/worker/.dev.vars` (never commit it) for Worker secrets during local development. The dashboard source in `apps/dashboard-pages` is static and calls `/api/*`; Pages Functions proxies those same-origin requests to the Worker using the `API_ORIGIN` Pages secret.

## Important limits and operations

- The collector uses GitHub-hosted runners; no process stays alive between scheduled runs.
- GitHub Actions free minutes depend on repository visibility and account plan. Public standard runners are free; private repositories have a monthly included allowance. Check [GitHub Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage).
- Cloudflare Workers Free has request/CPU limits. This Worker intentionally performs short database and Telegram API operations; source collection and LLM calls stay in Actions.
- OpenRouter's free models are rate-limited and may be unavailable. A failed LLM run does not send drafts.
- Telegram previews are a second copy of the draft. On reject/publish the bot replaces or deletes the message where possible; the Worker cleanup attempts to delete expired previews. Telegram delivery failures are retried hourly for unsent queue rows.
- The existing local Node bot, SQLite queue, X OAuth client and poster remain for local development/legacy use. Do not start the local polling bot against the same Telegram token while the webhook is configured. Do not run the X poster.
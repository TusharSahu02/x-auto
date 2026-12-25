# x-auto deployment guide (Cloudflare + GitHub Actions)

This guide deploys the serverless, **manual-publishing** version of x-auto. It does not require a VPS, always-on process, Docker host, Redis, Supabase or X API subscription.

## 1. What gets deployed

| Component | Host | Purpose |
|---|---|---|
| Collector and AI drafting | GitHub Actions | Scheduled source collection, filtering, ranking and AI drafting |
| API and Telegram webhook | Cloudflare Worker | Receives drafts, serves dashboard API, handles Telegram actions and cleanup |
| Queue and deduplication | Cloudflare D1 | Stores active drafts, approval state and source IDs |
| Dashboard | Cloudflare Pages | Static dashboard; Pages Function proxies API requests to Worker |
| Approval | Telegram bot | Sends drafts for approve/reject/edit |
| Publishing | Manual on X | Copy approved text to X, then mark it published |

**Automatic X publishing is not enabled.** Your X Client ID/Secret are not required for this deployment. After manually publishing, mark the draft published so its active queue content is deleted.

The collector schedule is 08:00, 13:00, 17:00 and 21:00 India time (the workflow expresses these in UTC; GitHub may delay scheduled runs).

## 2. Prerequisites

- This repository pushed to GitHub, with the deployment branch named `main`.
- A Cloudflare account.
- Node.js 22+ and npm installed locally.
- A Telegram bot created with [@BotFather](https://t.me/BotFather).
- An OpenRouter API key and a currently available model ID ending in `:free`.
- Optional: Reddit API credentials for authenticated Reddit collection.

Run terminal commands from the repository root unless specified.

## 3. Create a Cloudflare API token

1. Sign in to Cloudflare.
2. Open **My Profile → API Tokens → Create Token** and create a custom token.
3. Grant the token permissions needed for this account:
   - **Workers Scripts: Edit**
   - **D1: Edit**
   - **Cloudflare Pages: Edit**
   - **Account Settings: Read**, if required by the account/token flow.
4. Restrict it to the account that will host x-auto.
5. Create the token and copy it immediately.

Find your **Cloudflare Account ID** in the Cloudflare dashboard (account overview or Workers & Pages page).

Keep the token and Account ID private. Never commit credentials to the repository.

## 4. Create the D1 database

From the repository root:

```bash
npm ci
npx wrangler login
npx wrangler d1 create x-auto
```

Copy the `database_id` printed by Wrangler. Open `apps/worker/wrangler.toml` and replace:

```toml
database_id = "REPLACE_WITH_D1_DATABASE_ID"
```

with your actual database ID:

```toml
database_id = "YOUR_REAL_DATABASE_ID"
```

Keep `database_name = "x-auto"` and `binding = "DB"` unchanged. Verify the placeholder is gone:

```bash
grep -n "database_id" apps/worker/wrangler.toml
```

The deployment workflow applies the remote SQL migration automatically. Do not create the tables manually.

## 5. Create the Telegram bot and find your user ID

### Bot token

1. Open [@BotFather](https://t.me/BotFather).
2. Send `/newbot` and follow the prompts.
3. Copy the bot token.
4. Open your new bot chat and press **Start** or send `/start`.

### Numeric owner ID

Use [@userinfobot](https://t.me/userinfobot) (or another trusted Telegram ID bot) to get your numeric Telegram user ID. Set this as `TELEGRAM_OWNER_ID`. It is not your Telegram username and not the bot's ID.

Only the configured owner ID is allowed to perform Telegram approval actions.

## 6. Create an OpenRouter key and choose a free model

1. Sign in to [OpenRouter](https://openrouter.ai/) and create an API key.
2. In the model catalogue, choose a model currently listed as free.
3. Copy its exact model identifier, including the `:free` suffix.

Expected format:

```text
provider/model-name:free
```

This is only a format example; select an actually available model in the catalogue. Free model availability and rate limits change. The collector workflow intentionally exits if `LLM_MODEL` does not end in `:free`; it does not fall back to a paid model.

## 7. Generate four distinct secrets

Run this command four times and save each output under a different name:

```bash
openssl rand -hex 32
```

| Secret | Purpose |
|---|---|
| `SERVERLESS_API_TOKEN` | Authenticates collector-to-Worker draft ingestion |
| `TELEGRAM_WEBHOOK_SECRET` | Protects the Telegram webhook URL and request |
| `DASHBOARD_SECRET` | Token/password entered on dashboard login |
| `SESSION_SECRET` | Signs dashboard session cookies |

Use a different random value for each. Store them in a password manager.

## 8. Configure GitHub Actions secrets and variables

In your GitHub repository, open **Settings → Secrets and variables → Actions**.

### Add these repository secrets

Use **New repository secret** for each row:

| Secret name | Value |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |
| `CLOUDFLARE_API_TOKEN` | Token from section 3 |
| `SERVERLESS_API_URL` | Worker base URL; see section 9 |
| `SERVERLESS_API_TOKEN` | Random token from section 7 |
| `TELEGRAM_BOT_TOKEN` | BotFather token |
| `TELEGRAM_OWNER_ID` | Your numeric Telegram user ID |
| `TELEGRAM_WEBHOOK_SECRET` | Random webhook secret |
| `DASHBOARD_SECRET` | Random dashboard login secret |
| `SESSION_SECRET` | Separate random session secret |
| `GH_ACTIONS_TOKEN` | Fine-grained GitHub token for manually dispatching the collector workflow (Actions: read/write) |
| `LLM_API_KEY` | OpenRouter API key |

Optional repository secrets:

| Secret name | When needed |
|---|---|
| `REDDIT_CLIENT_ID` | Authenticated Reddit API access |
| `REDDIT_CLIENT_SECRET` | Authenticated Reddit API access |

Create `GH_ACTIONS_TOKEN` as a fine-grained personal access token scoped only to this repository, with **Actions: Read and write** permission. The dashboard Worker uses it to dispatch `.github/workflows/collect.yml`; it is never exposed to the browser. GitHub Actions separately provides its own `GITHUB_TOKEN` for collector jobs.

### Add this repository variable

Under **Variables**, create:

| Variable name | Value |
|---|---|
| `LLM_MODEL` | Exact OpenRouter model ID ending in `:free` |

Optional variable:

| Variable name | Value |
|---|---|
| `LLM_BASE_URL` | `https://openrouter.ai/api/v1` |

The workflow already defaults the base URL to OpenRouter, so this variable can be omitted if using OpenRouter.

**Do not put credentials in Variables.** API keys, tokens, bot credentials and login/session secrets belong in Secrets.

## 9. Determine the Worker URL

The Worker name in `apps/worker/wrangler.toml` is `x-auto-api`. Its default URL has this format:

```text
https://x-auto-api.YOUR-CLOUDFLARE-SUBDOMAIN.workers.dev
```

Your Cloudflare Workers subdomain is account-specific. You can find it in Cloudflare's Workers & Pages area. After deployment, copy the exact Worker URL from the GitHub Actions log or the Worker details page.

Set GitHub secret `SERVERLESS_API_URL` to the exact base URL:
- Include `https://`.
- Do not append `/api`, `/health` or a webhook path.
- Prefer no trailing slash.

The collector uses this URL to submit drafts. The Pages deployment also uses it as the `API_ORIGIN` proxy target.

## 10. Deploy Worker and Pages

Before proceeding, confirm:
- The real D1 database ID is saved in `apps/worker/wrangler.toml`.
- All required GitHub secrets in section 8 exist.
- `LLM_MODEL` is configured as a repository variable and ends with `:free`.
- `SERVERLESS_API_URL` is the correct Worker base URL.

Commit and push the D1 configuration:

```bash
git add apps/worker/wrangler.toml
git commit -m "Configure Cloudflare D1 database"
git push origin main
```

Then open the repository's **Actions** tab:

1. Select **Deploy serverless application**.
2. Click **Run workflow** and select `main` (or let the push trigger it).
3. Wait for both jobs to complete successfully.

The workflow:
1. Installs dependencies using `npm ci`.
2. Applies remote D1 migrations.
3. Deploys the `x-auto-api` Worker.
4. Copies GitHub secrets into the Worker as secrets.
5. Creates the Pages project `x-auto-dashboard` if needed.
6. Deploys the static dashboard from `apps/dashboard-pages`.
7. Sets Pages secret `API_ORIGIN` to the value of `SERVERLESS_API_URL`.

If a job fails, open its log and fix the first failing step before rerunning.

### Verify Worker health

Open this URL with your real hostname:

```text
https://x-auto-api.YOUR-CLOUDFLARE-SUBDOMAIN.workers.dev/health
```

Expected response:

```json
{"ok":true,"service":"x-auto-api"}
```

### Find the dashboard

Open Cloudflare **Workers & Pages → x-auto-dashboard → Deployments**. The URL will look similar to:

```text
https://x-auto-dashboard.pages.dev
```

Open it. Sign in using the exact `DASHBOARD_SECRET` value you saved in GitHub.

## 11. Configure the Telegram webhook

Do this only after the Worker is deployed and its secrets have been configured.

From the repository root on your local machine, run (replace the example values):

```bash
TELEGRAM_BOT_TOKEN='YOUR_BOT_TOKEN' \
SERVERLESS_API_URL='https://x-auto-api.YOUR-CLOUDFLARE-SUBDOMAIN.workers.dev' \
TELEGRAM_WEBHOOK_SECRET='YOUR_WEBHOOK_SECRET' \
node scripts/set-telegram-webhook.mjs
```

Use the same values stored in GitHub Secrets. Expected output:

```text
Telegram webhook configured successfully.
```

Do not share the bot token or full Telegram API request URL in logs or issue reports.

**Do not run the old local polling bot** (`npm run bot`) using this same bot token while the webhook is configured. Do not run the legacy X poster.

## 12. Run the first collection

1. Open GitHub **Actions**.
2. Select **Collect and draft**.
3. Click **Run workflow**.
4. Inspect the run logs.
5. Check Telegram for a draft notification.
6. Open the Pages dashboard and sign in.

The collector gathers configured sources, filters/ranks candidates, drafts with the OpenRouter free model and sends new drafts to the Worker. The Worker stores them in D1 and sends Telegram previews.

A successful run can produce zero drafts if no sources meet your filters. Free models can also be rate-limited or temporarily unavailable. Check the workflow logs before treating an empty queue as a deployment failure.

The hosted runner does not have your personal Agent Reach browser session. The workflow deliberately disables the X/Agent Reach source; Reddit, Hacker News and GitHub sources are used instead.

## 13. Test the complete lifecycle

Use a test draft:

1. Confirm it appears in Telegram and the dashboard.
2. Optionally edit it in the dashboard, or reply to its Telegram preview with replacement text.
3. Approve it in Telegram or the dashboard.
4. Copy the approved text and publish it manually on X.
5. After posting, choose **Mark published after manual posting** in Telegram or **Mark published** in the dashboard.
6. Confirm the item disappears from the active queue.
7. Test Reject on a different draft and confirm it disappears.

Do not mark a draft published until you have actually posted it. Mark published deletes the active queue content.

## 14. Retention and deletion behavior

- Reject: active D1 queue row deleted immediately.
- Mark published: active D1 queue row deleted immediately.
- Expiry: Worker cron runs hourly and removes expired queue rows.
- Source IDs and collector-side SQLite caches are pruned to a seven-day window.
- Telegram is a separate copy; the Worker attempts to remove or edit its preview when possible. Telegram API failures may prevent preview deletion even after the D1 row is gone.

Cloudflare D1 Time Travel has a separate recovery window. A deleted row may remain recoverable through that feature during its retention period. Active-table deletion is not immediate irreversible erasure.

## 15. Troubleshooting

| Problem | Check |
|---|---|
| D1 migration fails | Confirm the database ID, account selection and D1 Edit permission. |
| Worker deployment auth failure | Check Cloudflare Account ID, API token and token permissions. |
| Worker returns 500 | Inspect Worker logs; confirm the deployment workflow configured all Worker secrets, including `GH_ACTIONS_TOKEN`. |
| `/health` works but login fails | Confirm Worker secret `DASHBOARD_SECRET`; enter that exact value in the dashboard. |
| Dashboard loads but API calls fail | Check Pages secret `API_ORIGIN` equals the exact Worker base URL; rerun deployment after correcting `SERVERLESS_API_URL`. |
| Manual Fetch button fails | Confirm `GH_ACTIONS_TOKEN` exists as a repository secret and has Actions: Read and write permission; rerun the deployment workflow after adding it. |
| Collector says model must be free | Set `LLM_MODEL` to `openrouter/free` or a currently available model ID ending in `:free`. |
| Collector gets 401 from Worker | GitHub `SERVERLESS_API_TOKEN` must match Worker secret `PUSH_TOKEN`. Rerun deployment after changing the GitHub secret. |
| No Telegram messages | Confirm you started the bot chat and verify bot token, owner ID and Worker logs. |
| Telegram webhook returns 403 | Ensure the webhook secret in Telegram setup matches GitHub secret `TELEGRAM_WEBHOOK_SECRET` and Worker secret of the same name. Run the webhook setup command again. |
| Pages project creation reports an error | Check Pages Edit permission and whether the project already exists; inspect the following Pages deploy step too. |
| No drafts are created | Inspect collector logs, source filters, Reddit credentials (if applicable), OpenRouter model availability/rate limits and the Worker queue response. Zero drafts can be normal. |

## 16. Updating after initial deployment

- Worker, Pages, shared package and deployment workflow changes trigger deployment when pushed to `main` (subject to the workflow path filters).
- Collector-only changes are picked up by the next scheduled or manual collector run.
- Run **Actions → Deploy serverless application → Run workflow** to redeploy manually.
- Run **Actions → Collect and draft → Run workflow** to collect immediately.
- If you change a GitHub secret used by the Worker, rerun the deployment workflow so it is copied into Cloudflare.
- If you change `SERVERLESS_API_URL`, rerun deployment so the Pages `API_ORIGIN` secret is refreshed; also rerun the Telegram webhook setup if the Worker URL changed.

## 17. Security checklist

- [ ] No real credentials or secrets are committed to Git.
- [ ] Cloudflare API token is restricted to the intended account and required permissions.
- [ ] API, webhook, dashboard and session secrets are four distinct random values.
- [ ] Telegram owner ID is the numeric user ID, not a username.
- [ ] Bot token and OpenRouter key are stored as GitHub Secrets.
- [ ] `LLM_MODEL` ends with `:free`.
- [ ] Dashboard login works.
- [ ] Only the configured Telegram owner can approve/reject drafts.
- [ ] Manual publish and delete lifecycle has been tested.

## Related implementation files

- Cloudflare Worker config: `apps/worker/wrangler.toml`
- D1 migration: `apps/worker/migrations/0001_initial.sql`
- Deploy workflow: `.github/workflows/deploy.yml`
- Collector workflow: `.github/workflows/collect.yml`
- Telegram webhook setup script: `scripts/set-telegram-webhook.mjs`
- Architecture/retention notes: `docs/SERVERLESS_DEPLOYMENT.md`

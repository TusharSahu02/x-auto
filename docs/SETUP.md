# Setup: local-only (collector + Telegram approval + X posting)

Everything runs on your machine. Use **Node 22** (`nvm use 22`).

## 1. Telegram bot (2 min)
1. In Telegram open **@BotFather** > `/newbot` > copy the token into `.env` as `TELEGRAM_BOT_TOKEN`.
2. Open **@userinfobot** > copy your numeric id into `.env` as `TELEGRAM_OWNER_ID`.
3. Open your new bot in Telegram and press **Start** (a bot cannot message you before that).

## 2. X developer app (posts from your MAIN account)
1. developer.x.com > create a Project/App > **User authentication settings**: OAuth 2.0, type **Web App / Confidential** or **Native**, permissions **Read and write**.
2. Callback URI: `http://127.0.0.1:8123/callback`
3. Copy the OAuth 2.0 **Client ID** (and Client Secret if shown) into `.env` as `X_CLIENT_ID`, `X_CLIENT_SECRET`.
4. In a browser signed in to your **main** account run `npm run x-auth` and approve. It prints `Authorized as @yourname`; if that is the wrong account, run it again.
   Tokens are saved to `.x-tokens.json` (git-ignored, mode 600) and refreshed automatically.

## 3. LLM
`LLM_API_KEY` (DeepSeek by default, see `.env.example`).

## 4. Run
```bash
npm run collect                 # dry run: shows what would be picked
npm run collect -- --live       # rewrites, queues, sends drafts to Telegram. Posts nothing.
npm run bot                     # keep running: handles your taps, posts approved items on schedule
```

## 4b. Dashboard (Next.js + Tailwind, recommended)
Add a long random `UI_TOKEN` (8+ characters) to `.env`. The dashboard is a separate Next.js app (keep `npm run bot` running too):
```bash
npm run dashboard:build         # once (or after UI code changes)
npm run dashboard               # serves http://127.0.0.1:3000
```
Sign in with `UI_TOKEN`.
- **Queue**: approve, reject or edit drafts (same rules as Telegram; approving here also updates the Telegram message).
- **Add a tweet**: paste a link to a tweet you like. It is read, rewritten with the usual checks, and queued for approval. Tick "watch this account" to add its author to Sources.
- **Sources**: add, remove, enable or disable X profiles, Reddit users, subreddits, Hacker News and GitHub; per-source instructions, weight, min likes.
- **Settings**: niche, audience, filters, skip replies/reposts, posting window, hours between posts, daily cap. Owner approval can never be switched off.
- **Style**: edit `style.md`; one click replaces link-only examples with the tweets' text.
- **Controls**: pause or resume posting, run the scraper now (once per 15 minutes), see the last result.
It listens on 127.0.0.1 only and checks the Host and Origin headers. Changes to Sources apply from the next scraper run; posting settings are re-read by the bot each tick. For dev use `npm run dashboard:dev`.

## 4c. X backfill and archive
- The first successful live X search looks back `sources.x_backfill_days` (default 7) and stores every fetched post in `archive.db`.
- Later X runs only search `sources.x_incremental_hours` (default 24). Unseen recent archive posts still feed drafting, so the 7-day backfill is consumed over subsequent runs.
- Drafts share the usual queue: nothing posts without your approval, and approved items drip out one at a time.

## 5. Schedule the scraper (3x/day IST)
`crontab -e`:
```
0 8,13,19 * * *  cd /home/tushar/Tushar/F-Projects/x-auto && . ~/.nvm/nvm.sh && nvm use 22 >/dev/null && npm run -s collect -- --live >> collect.log 2>&1
```
Keep the bot alive with `pm2 start "npm run bot" --name x-auto-bot` (or a systemd user service). Run both under Node 22.

## How posting is guarded
- Collector only ever creates `pending_approval` items. Only your Telegram tap on Approve makes one `approved`; only `approved` items are posted.
- Telegram updates from any other user id are ignored silently.
- Posts go out one at a time: every `schedule.drip_every_hours` (3), only between 09:00 and 21:00 IST, max `posting.max_per_day` (14).
- Unapproved drafts expire after `queue.expire_after_hours` (24h). `/pause` in Telegram stops all posting.

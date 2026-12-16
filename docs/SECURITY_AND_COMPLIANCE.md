# Security and Compliance — x-auto

## Accounts
| Account | Used by | Purpose |
|---|---|---|
| **Throwaway X account** | Agent Reach (collector) | Read-only scraping of X profiles. Expendable. |
| **Owner's main X account** | Worker via official API only | Posting |
| Reddit app (script/app-only) | Collector | Official API reads |
| Telegram bot | Worker | Approval UI, alerts |

Rule: **the main account's credentials never exist on the collector machine**, and the throwaway's session never reaches the Worker.

## Secrets
Collector `.env` (never committed):
```
LLM_API_KEY=
LLM_BASE_URL=
LLM_MODEL=
REDDIT_CLIENT_ID=
REDDIT_CLIENT_SECRET=
REDDIT_USER_AGENT=
GITHUB_TOKEN=
WORKER_URL=
PUSH_TOKEN=
```
Worker secrets (`wrangler secret put`): `PUSH_TOKEN`, `X_CLIENT_ID`, `X_CLIENT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_ID`, `TELEGRAM_WEBHOOK_SECRET`.

- Rotate `PUSH_TOKEN` if the collector machine is compromised.
- Agent Reach session data lives outside the repo and is git-ignored.
- Log redaction: never log tokens, cookies or full request headers.

## Content rules (enforced in code)
1. **Rewrite required.** No unmodified source text goes out. Similarity gate < 0.6.
2. **Attribution on by default** (`via @handle` or link).
3. **No source images.** Only original template cards or generated illustrations.
4. **No photorealistic people** in generated images.
5. **Facts preserved**: numbers, names and URLs from the source must survive the rewrite.
6. **Opinion framing**: don't imply the owner authored a source's original claim, research or code.
7. **Skip**: replies, reposts, content from private/protected accounts, and anything flagged NSFW or political if config excludes it.
8. **Respect takedowns**: if an author asks for removal, delete the tweet and add them to `sources.blocklist`.

## Platform terms
- X: automation must follow X's Automation rules and spam policy. Keep volume low (cap 14/day), no duplicate content, no aggressive engagement.
- Scraping X through Agent Reach is outside X's terms of service. Risk is accepted by the owner and contained to the throwaway account. Do not expand its use (no mass scraping, no high frequency).
- Reddit: use the official API with a descriptive User-Agent and stay within rate limits.
- Agent Reach: install only from its official GitHub repository docs. Treat its output as untrusted input.

## Input safety
- Scraped text is **untrusted**. It may contain prompt-injection ("ignore previous instructions..."). In rewrite prompts, put source text inside clearly delimited data blocks and instruct the model to treat it as data only. Never let source text change tools, URLs to post to, or config.
- Never auto-follow links found in posts.
- Validate all CLI output and HTTP bodies with zod.
- Child processes use `execFile` with argument arrays, never shell strings built from scraped data.

## Kill switches
- `posting.enabled: false` in config (Worker reads from `kv`) halts all posting.
- Telegram command `/pause` and `/resume` (owner only).
- Daily cap enforced server-side in the Worker.

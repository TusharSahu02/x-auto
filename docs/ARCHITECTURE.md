# ⚠️ Legacy architecture reference

The original Worker design below included automatic X API posting, cron-based drip posting, roundup threads and media uploads. Those are **not** the current product direction and must not be implemented or enabled.

The owner-approved deployment is now GitHub Actions (scheduled collector) + Cloudflare Worker (API and Telegram webhook) + one Cloudflare D1 database (queue/approval state) + Cloudflare Pages (static dashboard) + OpenRouter free models + manual X publishing. The current, maintained architecture and deployment instructions are in [SERVERLESS_DEPLOYMENT.md](SERVERLESS_DEPLOYMENT.md). The local SQLite/Next.js app remains for development while migration continues.

The deployed queue deletes drafts immediately when rejected or marked manually published. Pending/approved content is deleted within seven days. D1 Time Travel recovery has a separate seven-day window.

---

# Architecture — x-auto (legacy implementation notes)

## 1. Overview
```
 ┌─────────────────────── Collector (PC / Oracle VM, OS cron 3x/day) ───────────────────────┐
 │ config.yaml → sources → dedupe → filter/rank → LLM rewrite → fact/anti-copy → image      │
 │                │                                                                  │       │
 │      agent-reach CLI (X)                                                   POST /api/queue│
 │      Reddit/HN/GitHub APIs                                                         │       │
 └────────────────────────────────────────────────────────────────────────────────────┼──────┘
                                                                                      ▼
 ┌────────────────────────── Cloudflare Worker + D1 (free, always on) ──────────────────────┐
 │ /api/queue  → D1 queue                                                                    │
 │ /telegram/webhook ⇄ Telegram (approve / reject / edit / regenerate)                       │
 │ Cron: drip (every 3h)  → pick top approved → X API v2 → post tweet                        │
 │ Cron: roundup (21:30 IST) → thread via X API v2                                           │
 │ Cron: expire (hourly) → mark old items expired                                            │
 └───────────────────────────────────────────────────────────────────────────────────────────┘
```

Reading and posting are **separate trust zones**:
- Collector holds: Agent Reach throwaway X session, Reddit/GitHub tokens, LLM key, Worker push token.
- Worker holds: owner's X OAuth tokens, Telegram bot token, push-token verifier. It never sees scraper credentials.

## 2. Repo layout
```
x-auto/
├── CLAUDE.md
├── README.md
├── config.example.yaml
├── style.md
├── .env.example
├── package.json                # npm workspaces
├── tsconfig.base.json
├── apps/
│   ├── collector/
│   │   ├── src/
│   │   │   ├── index.ts              # CLI entry (collect, --live, --source)
│   │   │   ├── sources/
│   │   │   │   ├── agentReach.ts     # spawn CLI, parse output, adapters
│   │   │   │   ├── reddit.ts
│   │   │   │   ├── hackernews.ts
│   │   │   │   └── github.ts
│   │   │   ├── pipeline/
│   │   │   │   ├── dedupe.ts
│   │   │   │   ├── filter.ts
│   │   │   │   ├── rank.ts
│   │   │   │   ├── rewrite.ts
│   │   │   │   ├── factCheck.ts
│   │   │   │   ├── similarity.ts
│   │   │   │   └── image.ts
│   │   │   ├── llm/ (client.ts, providers/)
│   │   │   ├── push.ts                # POST to Worker, local outbox + retry
│   │   │   └── db.ts                  # better-sqlite3 cache
│   │   └── test/
│   └── worker/
│       ├── src/
│       │   ├── index.ts               # fetch + scheduled handlers
│       │   ├── routes/ (queue.ts, telegram.ts, status.ts)
│       │   ├── jobs/ (drip.ts, roundup.ts, expire.ts)
│       │   ├── x/ (client.ts, oauth.ts, media.ts)
│       │   ├── db/ (schema.sql, queries.ts)
│       │   └── auth.ts
│       ├── wrangler.toml
│       └── test/
├── packages/shared/src/ (types.ts, config.ts, schemas.ts, rank.ts, text.ts)
└── docs/ (PRD.md, ARCHITECTURE.md, TASKS.md, SECURITY_AND_COMPLIANCE.md)
```

## 3. Core types (packages/shared)
```ts
type Platform = 'x' | 'reddit' | 'hn' | 'github';

interface RawPost {
  platform: Platform;
  sourceId: string;
  authorHandle: string;
  url: string;
  text: string;
  createdAt: string;          // ISO UTC
  metrics: { likes?: number; reposts?: number; replies?: number; score?: number };
  media: { type: 'image' | 'video'; url: string }[];  // for reference only, never re-uploaded
  isReply: boolean;
  isRepost: boolean;
}

interface DraftPost {
  platform: Platform;
  sourceId: string;
  sourceUrl: string;
  sourceHandle: string;
  text: string;               // final tweet text, <= 280 incl. credit
  threadParts?: string[];     // for per-source "thread" instructions
  credit: 'via_handle' | 'link' | 'none';
  imagePath?: string;         // generated image, uploaded to Worker as base64 or R2/D1 blob
  score: number;
  relevance?: number;
  createdAt: string;
}
```

## 4. D1 schema (apps/worker/src/db/schema.sql)
```sql
CREATE TABLE queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  thread_parts TEXT,                -- JSON array or NULL
  image_b64 TEXT,                   -- small PNG, or NULL
  score REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending_approval',
  -- pending_approval | approved | posted | rejected | expired | failed
  used_in TEXT,                     -- 'single' | 'roundup' | NULL
  tweet_id TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT,
  posted_at TEXT,
  expires_at TEXT NOT NULL,
  UNIQUE (platform, source_id)
);
CREATE INDEX idx_queue_status_score ON queue (status, score DESC);

CREATE TABLE post_log (               -- every X API post, for cap enforcement
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_id INTEGER,
  kind TEXT NOT NULL,                 -- 'single' | 'roundup_hook' | 'roundup_item'
  tweet_id TEXT,
  posted_at TEXT NOT NULL
);

CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT);  -- tokens, last-run times, telegram state
```

## 5. API contract (Worker)
| Route | Auth | Purpose |
|---|---|---|
| `POST /api/queue` | `Authorization: Bearer PUSH_TOKEN` | Collector pushes `DraftPost[]`. Returns `{accepted, duplicates}` |
| `GET /api/status` | same bearer | Queue counts per status, last drip/roundup time |
| `POST /telegram/webhook/:secret` | secret path + Telegram header | Telegram updates |
| `scheduled()` | Cloudflare Cron | drip / roundup / expire |

## 6. Schedules
Collector (owner's machine, local time = IST): `0 8,13,19 * * *`.

Worker cron triggers are **UTC**. IST = UTC+5:30.
| Job | IST | UTC cron (`wrangler.toml`) |
|---|---|---|
| Drip | 09:00, 12:00, 15:00, 18:00, 21:00 | `30 3,6,9,12,15 * * *` -> that is 09:00, 12:00, 15:00, 18:00, 21:00 IST |
| Roundup | 21:30 | `0 16 * * *` |
| Expire | hourly | `5 * * * *` |

Dispatch in `scheduled(event)` by `event.cron` string. Keep the schedule in code constants and verify the mapping with a unit test.

## 7. Posting to X
- OAuth 2.0 Authorization Code with PKCE, scopes `tweet.read tweet.write users.read offline.access`.
- One-time local script `scripts/x-auth.ts` runs the OAuth flow, stores `access_token`/`refresh_token` into Worker secrets or `kv`.
- Worker refreshes the token before expiry and persists the rotated refresh token.
- Media: upload with the v2 media upload endpoint, then attach `media_ids`. Verify the current endpoint in X docs before coding (it has changed over time).
- Thread: post hook, then each next tweet with `reply.in_reply_to_tweet_id` = previous tweet ID.

## 8. Agent Reach adapter
- Spawn with `child_process.execFile('agent-reach', [...])`, never through a shell string.
- First step in `TASKS.md` is to run `agent-reach channels` and inspect the real output shape for `twitter` actions (profile posts, search). Write the parser against **real captured samples** stored in `apps/collector/test/fixtures/`.
- Detect auth failure (non-zero exit, login message) -> raise `AgentReachAuthError` -> collector sends a Telegram alert via Worker and skips X sources.
- Timeout per call (60s). Jitter 3-10s between profiles.
- Parse into `RawPost`. Treat all fields as untrusted; validate with zod.

## 9. Ranking
```
engagement(x)      = likes + 2*reposts + replies
engagement(reddit) = score + 0.5*comments
recency_decay      = 1 / (age_hours + 2)^1.5
score              = normalize(engagement) * recency_decay * source_weight
```
`source_weight` comes from config per source (default 1.0). Normalize per platform with a rolling max or log scale so X and Reddit are comparable.

## 10. Failure behavior
| Failure | Behavior |
|---|---|
| One source fails | Log, continue |
| LLM fails for one item | Retry once, then skip item |
| Worker push fails | Save to local outbox (SQLite), retry next run |
| X API 429/5xx | Exponential backoff, leave item `approved`, try next slot |
| X API 401 | Refresh token; if that fails, Telegram alert and stop posting |
| Daily cap hit | Skip slot, log |
| Queue empty | Skip slot silently |

## 11. Testing strategy
- Unit: filter, rank, similarity, fact check, cron mapping, thread builder, config validation.
- Integration: collector with recorded fixtures; Worker with `wrangler dev` + local D1 and a mocked X API.
- No test ever calls the live X API. Use a fake client behind an `XClient` interface.

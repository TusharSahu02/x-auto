import 'dotenv/config';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { loadConfig, type Config } from '@x-auto/shared';
import { llmFromEnv } from './llm/client.js';
import { defaultResolver } from './pipeline/links.js';
import { fetchTweetByUrl } from './sources/tweetByUrl.js';
import { createUi, listenUi } from './ui/server.js';
import { handleUpdate } from './bot/handler.js';
import { resendUnsent } from './bot/notify.js';
import { dripOnce } from './poster.js';
import { QueueStore } from './queue/store.js';
import { HttpTelegramApi } from './telegram/api.js';
import { HttpXClient } from './x/client.js';
import { FileTokenStore } from './x/tokens.js';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function main() {
  const log = pino({ level: process.env.LOG_LEVEL ?? 'info' }, pino.destination(2));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const ownerId = Number(process.env.TELEGRAM_OWNER_ID);
  if (!token || !Number.isInteger(ownerId) || ownerId <= 0) {
    console.error('Set TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_ID in .env');
    process.exit(1);
  }

  const root = process.cwd();
  const configPath = resolve(root, existsSync(resolve(root, 'config.yaml')) ? 'config.yaml' : 'config.example.yaml');
  let cfg: Config = loadConfig(configPath);
  /** Re-read each tick so Settings changes in the dashboard apply without a restart. A bad edit keeps the last good config. */
  const getCfg = (): Config => {
    try {
      cfg = loadConfig(configPath);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'config.yaml is invalid; keeping the last good config');
    }
    return cfg;
  };
  const queue = new QueueStore(resolve(root, 'queue.db'));
  const api = new HttpTelegramApi(token);

  const tokenFile = resolve(root, process.env.X_TOKEN_FILE ?? '.x-tokens.json');
  const store = new FileTokenStore(tokenFile);
  const x =
    process.env.X_CLIENT_ID && (await store.load())
      ? new HttpXClient({ clientId: process.env.X_CLIENT_ID, clientSecret: process.env.X_CLIENT_SECRET, store })
      : null;
  if (!x) log.warn('X is not set up (X_CLIENT_ID or tokens missing). Approvals work, but nothing will be posted. Run: npm run x-auth');

  const notify = async (text: string) => {
    try {
      await api.sendMessage(ownerId, text);
    } catch (err) {
      log.warn({ err: (err as Error).message }, 'could not notify owner');
    }
  };

  const resent = await resendUnsent(queue, api, ownerId).catch((err) => {
    log.warn({ err: (err as Error).message }, 'could not resend unsent drafts');
    return 0;
  });
  log.info({ resent, posting: x ? 'enabled' : 'disabled' }, 'bot started');

  let ui: ReturnType<typeof listenUi> | null = null;
  if (process.env.UI_TOKEN && process.env.UI_TOKEN.length >= 8) {
    const port = Number(process.env.UI_PORT ?? 3000);
    ui = listenUi(
      createUi({
        queue,
        configPath,
        stylePath: resolve(root, cfg.rewrite.style_file),
        token: process.env.UI_TOKEN,
        now: () => new Date(),
        llm: llmFromEnv(process.env),
        fetchTweet: (u) => fetchTweetByUrl(u),
        resolver: defaultResolver,
        api,
        ownerId,
        runCollect: () =>
          new Promise((res) => {
            execFile('npm', ['run', '-s', 'collect', '--', '--live'], { cwd: root, timeout: 600_000, maxBuffer: 5_000_000 }, (err, stdout, stderr) => {
              // eslint-disable-next-line no-control-regex
              res({ ok: !err, output: `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;]*m/g, '').trim() });
            });
          }),
      }),
      port,
    );
    log.info({ url: `http://localhost:${port}` }, 'dashboard started');
  } else {
    log.warn('Dashboard is off: set UI_TOKEN (8+ characters) in .env to enable it at http://localhost:3000');
  }

  let stop = false;
  process.on('SIGINT', () => (stop = true));
  process.on('SIGTERM', () => (stop = true));

  let offset = Number(queue.getKv('tg_offset') ?? 0);
  let failures = 0;
  while (!stop) {
    try {
      const updates = await api.getUpdates(offset, 25);
      for (const u of updates) {
        try {
          await handleUpdate(u, { api, queue, ownerId, now: () => new Date() });
        } catch (err) {
          log.error({ err: (err as Error).message }, 'update handler failed');
        }
        offset = u.update_id + 1;
        queue.setKv('tg_offset', String(offset));
      }
      failures = 0;
    } catch (err) {
      failures++;
      log.warn({ err: (err as Error).message }, 'telegram poll failed');
      await sleep(Math.min(60_000, 2000 * failures));
    }

    try {
      const now = new Date();
      const expired = queue.expireOld(now);
      if (expired) log.info({ expired }, 'expired old items');
      if (x) {
        const r = await dripOnce({ queue, x, cfg: getCfg(), now, notify });
        if (r.action !== 'skipped') log.info(r, 'drip');
      }
    } catch (err) {
      log.error({ err: (err as Error).message }, 'tick failed');
    }
  }
  ui?.close();
  queue.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

import 'dotenv/config';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { loadConfig } from '@x-auto/shared';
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
  const cfg = loadConfig(resolve(root, existsSync(resolve(root, 'config.yaml')) ? 'config.yaml' : 'config.example.yaml'));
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
        const r = await dripOnce({ queue, x, cfg, now, notify });
        if (r.action !== 'skipped') log.info(r, 'drip');
      }
    } catch (err) {
      log.error({ err: (err as Error).message }, 'tick failed');
    }
  }
  queue.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

import 'dotenv/config';
import { closeSync, existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pino from 'pino';
import { loadConfig, type Config } from '@x-auto/shared';
import { handleUpdate } from './bot/handler.js';
import { resendUnsent } from './bot/notify.js';
import { dripOnce } from './poster.js';
import { QueueStore } from './queue/store.js';
import { HttpTelegramApi, TelegramPollingConflictError } from './telegram/api.js';
import { HttpXClient } from './x/client.js';
import { FileTokenStore } from './x/tokens.js';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Prevent two local bot processes from polling Telegram with the same token. */
function acquireBotLock(path: string): () => void {
  const create = () => {
    const fd = openSync(path, 'wx', 0o600);
    writeFileSync(fd, `${process.pid}\n${Date.now()}\n`);
    return () => {
      try { closeSync(fd); } catch { /* already closed */ }
      try { unlinkSync(path); } catch { /* already removed */ }
    };
  };

  try {
    return create();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
  }

  const pid = Number(readFileSync(path, 'utf8').split(/\s+/)[0]);
  if (Number.isInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      throw new Error(`Another x-auto bot is already running (PID ${pid}). Stop it before starting another.`);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
    }
  }

  // The previous process died without cleaning up its lock.
  unlinkSync(path);
  return create();
}

async function main() {
  const log = pino({ level: process.env.LOG_LEVEL ?? 'info' }, pino.destination(2));
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const ownerId = Number(process.env.TELEGRAM_OWNER_ID);
  if (!token || !Number.isInteger(ownerId) || ownerId <= 0) {
    console.error('Set TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_ID in .env');
    process.exit(1);
  }

  const root = process.cwd();
  const releaseLock = acquireBotLock(resolve(root, '.bot.lock'));
  process.once('exit', releaseLock);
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
      if (err instanceof TelegramPollingConflictError) {
        log.error({ err: err.message }, 'bot stopped to avoid competing Telegram pollers');
        process.exitCode = 1;
        stop = true;
      } else {
        failures++;
        log.warn({ err: (err as Error).message }, 'telegram poll failed');
        await sleep(Math.min(60_000, 2000 * failures));
      }
    }

    if (stop) break;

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
  queue.close();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

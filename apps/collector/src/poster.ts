import { tweetLength, type Config } from '@x-auto/shared';
import type { QueueStore } from './queue/store.js';
import { XApiError, type XClient } from './x/client.js';

export interface LocalParts {
  date: string;
  month: string;
  minutes: number;
}

export function localParts(d: Date, timeZone: string): LocalParts {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, month: `${parts.year}-${parts.month}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export type DripResult =
  | { action: 'posted'; id: number; tweetId: string }
  | { action: 'failed'; id: number; reason: string }
  | { action: 'skipped'; reason: 'paused' | 'backoff' | 'outside_window' | 'interval' | 'daily_cap' | 'monthly_cap' | 'nothing_approved' | 'retry_later' | 'credits_depleted' };

export interface DripDeps {
  queue: QueueStore;
  x: XClient;
  cfg: Pick<Config, 'schedule' | 'posting'>;
  now: Date;
  notify?: (text: string) => Promise<void>;
}

const MAX_ATTEMPTS = 3;
const RATE_LIMIT_BACKOFF_MS = 15 * 60_000;

/**
 * Post at most one approved item. Only items the owner approved on Telegram are ever candidates:
 * queue.nextApproved() reads status = 'approved', which only the bot's approve() can set.
 */
export async function dripOnce(d: DripDeps): Promise<DripResult> {
  const { queue, cfg, now } = d;
  const tz = cfg.schedule.timezone;
  const notify = d.notify ?? (async () => {});

  if (queue.getKv('paused') === '1' || !cfg.posting.enabled) return { action: 'skipped', reason: 'paused' };
  const backoff = queue.getKv('x_backoff_until');
  if (backoff && new Date(backoff) > now) return { action: 'skipped', reason: 'backoff' };

  const local = localParts(now, tz);
  const [start, end] = cfg.schedule.drip_window;
  if (local.minutes < toMinutes(start) || local.minutes > toMinutes(end)) return { action: 'skipped', reason: 'outside_window' };

  const last = queue.lastPostedAt();
  if (last && now.getTime() - new Date(last).getTime() < cfg.schedule.drip_every_hours * 3_600_000) return { action: 'skipped', reason: 'interval' };

  const recent = queue.postedTimesSince(new Date(now.getTime() - 40 * 86_400_000).toISOString()).map((t) => localParts(new Date(t), tz));
  if (recent.filter((p) => p.date === local.date).length >= cfg.posting.max_per_day) return { action: 'skipped', reason: 'daily_cap' };
  if (recent.filter((p) => p.month === local.month).length >= cfg.posting.max_per_month) return { action: 'skipped', reason: 'monthly_cap' };

  const item = queue.nextApproved(now);
  if (!item) return { action: 'skipped', reason: 'nothing_approved' };

  if (tweetLength(item.text) > 280) {
    queue.markFailed(item.id, 'text longer than 280 characters');
    await notify(`⚠️ #${item.id} not posted: longer than 280 characters.`);
    return { action: 'failed', id: item.id, reason: 'too_long' };
  }

  try {
    const { id: tweetId } = await d.x.postTweet(item.text);
    queue.markPosted(item.id, tweetId, now);
    await notify(`🚀 Posted #${item.id}: https://x.com/i/status/${tweetId}`);
    return { action: 'posted', id: item.id, tweetId };
  } catch (err) {
    const e = err instanceof XApiError ? err : new XApiError(0, (err as Error).message, true);
    if (e.status === 429) {
      queue.setKv('x_backoff_until', new Date(now.getTime() + RATE_LIMIT_BACKOFF_MS).toISOString());
      return { action: 'skipped', reason: 'backoff' };
    }
    // Billing failures are not content failures. Keep the owner's approved draft intact and
    // pause publishing so the bot does not repeatedly hit a depleted X API balance.
    if (e.status === 402 && /credits depleted|payment required/i.test(e.message)) {
      queue.setKv('paused', '1');
      await notify(`⏸ X API credits are depleted. #${item.id} is still approved and has NOT been posted. Add credits in the X Developer Console, then send /resume in Telegram.`);
      return { action: 'skipped', reason: 'credits_depleted' };
    }
    if (e.retryable) {
      const attempts = queue.recordAttempt(item.id, e.message);
      if (attempts < MAX_ATTEMPTS) return { action: 'skipped', reason: 'retry_later' };
    }
    queue.markFailed(item.id, e.message);
    await notify(`⚠️ #${item.id} failed: ${e.message}`);
    return { action: 'failed', id: item.id, reason: e.message };
  }
}

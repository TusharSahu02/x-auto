import { describe, expect, it } from 'vitest';
import { QueueStore } from '../src/queue/store.js';
import { handleUpdate } from '../src/bot/handler.js';
import { enqueueAndNotify, resendUnsent } from '../src/bot/notify.js';
import { click, draft, fakeTelegram, OWNER, say } from './helpers.js';

const now = new Date('2026-12-16T06:00:00Z');
const later = new Date('2026-12-16T07:00:00Z');

function setup() {
  const queue = new QueueStore(':memory:');
  const tg = fakeTelegram();
  const deps = { api: tg.api, queue, ownerId: OWNER, now: () => later };
  return { queue, tg, deps };
}

describe('QueueStore', () => {
  it('starts every item unapproved and ignores duplicates', () => {
    const q = new QueueStore(':memory:');
    const id = q.enqueue(draft('1'), '2026-12-17T06:00:00Z', now);
    expect(id).toBeGreaterThan(0);
    expect(q.get(id as number)?.status).toBe('pending_approval');
    expect(q.enqueue(draft('1'), '2026-12-17T06:00:00Z', now)).toBeNull();
    expect(q.nextApproved(later)).toBeNull();
  });

  it('/resume restores approved drafts blocked only by depleted X credits', async () => {
    const { queue, tg, deps } = setup();
    const id = queue.enqueue(draft('1'), '2026-12-17T06:00:00Z', now) as number;
    queue.approve(id, now);
    queue.markFailed(id, 'X API 402: credits depleted');
    queue.setKv('paused', '1');
    await handleUpdate(say('/resume'), deps);
    expect(queue.get(id)?.status).toBe('approved');
    expect(queue.get(id)?.error).toBeNull();
    expect(queue.getKv('paused')).toBeNull();
    expect(tg.sent.at(-1)?.text).toContain('Restored 1');
  });

  it('approve works once, only from pending, and not after expiry', () => {
    const q = new QueueStore(':memory:');
    const id = q.enqueue(draft('1'), '2026-12-17T06:00:00Z', now) as number;
    expect(q.approve(id, later)).toBe(true);
    expect(q.approve(id, later)).toBe(false);
    const id2 = q.enqueue(draft('2'), '2026-12-16T06:30:00Z', now) as number;
    expect(q.approve(id2, later)).toBe(false); // expired before approval
  });

  it('rejected and expired items are never next', () => {
    const q = new QueueStore(':memory:');
    const a = q.enqueue(draft('1'), '2026-12-17T06:00:00Z', now) as number;
    const b = q.enqueue(draft('2'), '2026-12-16T06:30:00Z', now) as number;
    q.approve(a, now);
    q.approve(b, now);
    q.reject(a);
    expect(q.nextApproved(later)).toBeNull(); // b expired at 06:30
    expect(q.expireOld(later)).toBe(1);
  });

  it('picks the highest score first', () => {
    const q = new QueueStore(':memory:');
    const lo = q.enqueue(draft('1', { score: 0.1 }), '2026-12-17T06:00:00Z', now) as number;
    const hi = q.enqueue(draft('2', { score: 0.9 }), '2026-12-17T06:00:00Z', now) as number;
    q.approve(lo, now);
    q.approve(hi, now);
    expect(q.nextApproved(later)?.id).toBe(hi);
  });
});

describe('Telegram bot', () => {
  it('sends drafts with Approve/Reject buttons and remembers the message id', async () => {
    const { queue, tg } = setup();
    const res = await enqueueAndNotify([draft('1'), draft('1'), draft('2')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    expect(res).toMatchObject({ queued: 2, duplicates: 1 });
    expect(tg.sent).toHaveLength(2);
    expect(tg.sent[0]?.keyboard?.[0]?.map((b) => b.callback_data)).toEqual(['a:1', 'r:1']);
    expect(queue.get(1)?.telegramMessageId).toBe(tg.sent[0]?.messageId);
  });

  it('owner taps Approve: item becomes approved', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    await handleUpdate(click('a:1'), deps);
    expect(queue.get(1)?.status).toBe('approved');
    expect(tg.edits.at(-1)?.text).toContain('Approved');
    expect(tg.edits.at(-1)?.keyboard).toBeUndefined();
  });

  it('ignores everything from anyone but the owner (no reply, no state change)', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    const before = tg.sent.length;
    await handleUpdate(click('a:1', 999), deps);
    await handleUpdate(say('/pause', 999), deps);
    await handleUpdate(say('/status', 999), deps);
    expect(queue.get(1)?.status).toBe('pending_approval');
    expect(queue.getKv('paused')).toBeNull();
    expect(tg.sent).toHaveLength(before);
    expect(tg.answers).toHaveLength(0);
  });

  it('Reject keeps it from ever being approved or posted', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    await handleUpdate(click('r:1'), deps);
    await handleUpdate(click('a:1'), deps);
    expect(queue.get(1)?.status).toBe('rejected');
    expect(queue.nextApproved(later)).toBeNull();
  });

  it('replying to a draft edits it, and it still needs approval', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    const mid = tg.sent[0]?.messageId as number;
    await handleUpdate(say('Better hook https://github.com/a/1', OWNER, mid), deps);
    expect(queue.get(1)?.text).toBe('Better hook https://github.com/a/1');
    expect(queue.get(1)?.status).toBe('pending_approval');
    expect(tg.edits.at(-1)?.keyboard).toBeDefined();
  });

  it('rejects an edit that is over 280 characters (links count 23)', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    const original = queue.get(1)?.text;
    await handleUpdate(say('x'.repeat(300), OWNER, tg.sent[0]?.messageId), deps);
    expect(queue.get(1)?.text).toBe(original);
    expect(tg.sent.at(-1)?.text).toContain('Too long');
  });

  it('cannot edit an item after it is approved', async () => {
    const { queue, tg, deps } = setup();
    await enqueueAndNotify([draft('1')], { queue, api: tg.api, chatId: OWNER, now, expireAfterHours: 24 });
    await handleUpdate(click('a:1'), deps);
    const original = queue.get(1)?.text;
    await handleUpdate(say('sneaky change', OWNER, tg.sent[0]?.messageId), deps);
    expect(queue.get(1)?.text).toBe(original);
  });

  it('/pause and /resume toggle posting', async () => {
    const { queue, deps } = setup();
    await handleUpdate(say('/pause'), deps);
    expect(queue.getKv('paused')).toBe('1');
    await handleUpdate(say('/resume'), deps);
    expect(queue.getKv('paused')).toBeNull();
  });

  it('resends drafts that never reached Telegram', async () => {
    const queue = new QueueStore(':memory:');
    const failing = fakeTelegram();
    failing.api.sendMessage = async () => { throw new Error('offline'); };
    const res = await enqueueAndNotify([draft('1')], { queue, api: failing.api, chatId: OWNER, now, expireAfterHours: 24 });
    expect(res.errors).toHaveLength(1);
    const ok = fakeTelegram();
    expect(await resendUnsent(queue, ok.api, OWNER)).toBe(1);
    expect(queue.unsent()).toHaveLength(0);
  });
});

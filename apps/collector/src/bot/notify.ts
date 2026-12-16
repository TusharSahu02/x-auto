import type { DraftPost } from '@x-auto/shared';
import type { QueueItem, QueueStore } from '../queue/store.js';
import type { TelegramApi } from '../telegram/api.js';
import { draftKeyboard, renderDraft } from './render.js';

export async function sendDraft(item: QueueItem, api: TelegramApi, chatId: number, queue: QueueStore): Promise<void> {
  const mid = await api.sendMessage(chatId, renderDraft(item), draftKeyboard(item.id));
  queue.setTelegramMessage(item.id, mid);
}

export interface EnqueueOptions {
  queue: QueueStore;
  api: TelegramApi;
  chatId: number;
  now: Date;
  expireAfterHours: number;
}

/** Queue drafts as pending_approval and send each to the owner. Nothing is approved here. */
export async function enqueueAndNotify(drafts: DraftPost[], o: EnqueueOptions) {
  let queued = 0;
  let duplicates = 0;
  const errors: string[] = [];
  const expiresAt = new Date(o.now.getTime() + o.expireAfterHours * 3_600_000).toISOString();
  for (const d of drafts) {
    const id = o.queue.enqueue(d, expiresAt, o.now);
    if (id === null) {
      duplicates++;
      continue;
    }
    queued++;
    const item = o.queue.get(id);
    if (!item) continue;
    try {
      await sendDraft(item, o.api, o.chatId, o.queue);
    } catch (err) {
      errors.push(`#${id}: ${(err as Error).message}`); // stays unsent; the bot resends on start
    }
  }
  return { queued, duplicates, errors };
}

/** Send drafts that were queued but never reached Telegram (network error, bot was offline). */
export async function resendUnsent(queue: QueueStore, api: TelegramApi, chatId: number): Promise<number> {
  let n = 0;
  for (const item of queue.unsent()) {
    await sendDraft(item, api, chatId, queue);
    n++;
  }
  return n;
}

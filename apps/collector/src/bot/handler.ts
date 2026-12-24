import { tweetLength } from '@x-auto/shared';
import type { QueueStore } from '../queue/store.js';
import type { TelegramApi, Update } from '../telegram/api.js';
import { draftKeyboard, renderDraft } from './render.js';

export interface BotDeps {
  api: TelegramApi;
  queue: QueueStore;
  ownerId: number;
  now: () => Date;
}

const HELP = [
  'x-auto approval bot',
  'Tap Approve or Reject under each draft. Reply to a draft with new text to edit it.',
  '/status  queue counts',
  '/queue   approved items waiting to post',
  '/pause   stop all posting',
  '/resume  allow posting again',
].join('\n');

/** Handles one Telegram update. Everything from anyone but the owner is ignored without a reply. */
export async function handleUpdate(u: Update, d: BotDeps): Promise<void> {
  if (u.callback_query) return handleCallback(u.callback_query, d);
  if (u.message?.text) return handleMessage(u.message, d);
}

async function handleCallback(cb: NonNullable<Update['callback_query']>, d: BotDeps): Promise<void> {
  if (cb.from.id !== d.ownerId) return;
  const m = /^([ar]):(\d+)$/.exec(cb.data ?? '');
  if (!m) {
    await d.api.answerCallback(cb.id);
    return;
  }
  const id = Number(m[2]);
  const item = d.queue.get(id);
  if (!item) {
    await d.api.answerCallback(cb.id, 'Draft not found');
    return;
  }
  const chatId = cb.message?.chat.id ?? d.ownerId;
  const messageId = cb.message?.message_id ?? item.telegramMessageId;

  if (m[1] === 'a') {
    if (!d.queue.approve(id, d.now())) {
      await d.api.answerCallback(cb.id, `Cannot approve: ${item.status}`);
      return;
    }
    const fresh = d.queue.get(id);
    await d.api.answerCallback(cb.id, 'Approved');
    if (fresh && messageId) await d.api.editMessage(chatId, messageId, renderDraft(fresh, '✅ Approved. It will post in the next free slot.'));
    return;
  }

  if (d.queue.reject(id)) {
    await d.api.answerCallback(cb.id, 'Rejected');
    const fresh = d.queue.get(id);
    if (fresh && messageId) await d.api.editMessage(chatId, messageId, renderDraft(fresh, '❌ Rejected. It will not be posted.'));
  } else {
    await d.api.answerCallback(cb.id, `Cannot reject: ${item.status}`);
  }
}

async function handleMessage(msg: NonNullable<Update['message']>, d: BotDeps): Promise<void> {
  if (msg.from?.id !== d.ownerId) return;
  const chatId = msg.chat.id;
  const text = (msg.text ?? '').trim();

  if (text.startsWith('/')) {
    const cmd = (text.split(/[\s@]/)[0] ?? '').toLowerCase();
    if (cmd === '/start' || cmd === '/help') await d.api.sendMessage(chatId, HELP);
    else if (cmd === '/status') {
      const c = d.queue.counts();
      const lines = ['pending_approval', 'approved', 'posted', 'rejected', 'expired', 'failed'].map((s) => `${s}: ${c[s] ?? 0}`);
      const paused = d.queue.getKv('paused') === '1';
      await d.api.sendMessage(chatId, [`Posting: ${paused ? 'PAUSED' : 'active'}`, ...lines, `Last post: ${d.queue.lastPostedAt() ?? 'never'}`].join('\n'));
    } else if (cmd === '/queue') {
      const items = d.queue.approvedWaiting(d.now());
      await d.api.sendMessage(chatId, items.length ? items.map((i) => `#${i.id} ${i.text.replace(/\s+/g, ' ').slice(0, 60)}`).join('\n') : 'No approved items waiting.');
    } else if (cmd === '/pause') {
      d.queue.setKv('paused', '1');
      await d.api.sendMessage(chatId, '⏸ Posting paused. Nothing will be posted until /resume.');
    } else if (cmd === '/resume') {
      const restored = d.queue.restoreBillingFailures();
      d.queue.deleteKv('paused');
      await d.api.sendMessage(chatId, `▶️ Posting resumed.${restored ? ` Restored ${restored} previously approved draft(s) blocked by depleted X credits.` : ''}`);
    } else await d.api.sendMessage(chatId, 'Unknown command. /help');
    return;
  }

  // Reply to a draft = edit it
  const replyTo = msg.reply_to_message?.message_id;
  if (!replyTo) return;
  const item = d.queue.findByTelegramMessage(replyTo);
  if (!item) return;
  if (item.status !== 'pending_approval') {
    await d.api.sendMessage(chatId, `#${item.id} is ${item.status}; only drafts waiting for approval can be edited.`);
    return;
  }
  const len = tweetLength(text);
  if (len > 280) {
    await d.api.sendMessage(chatId, `Too long: ${len}/280 characters (links count as 23). Not changed.`);
    return;
  }
  d.queue.updateText(item.id, text);
  const fresh = d.queue.get(item.id);
  if (fresh) {
    await d.api.editMessage(chatId, replyTo, renderDraft(fresh, '✏️ Edited. Tap Approve when it looks right.'), draftKeyboard(item.id));
  }
}

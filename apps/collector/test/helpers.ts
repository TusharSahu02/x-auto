import type { DraftPost } from '@x-auto/shared';
import type { Button, TelegramApi, Update } from '../src/telegram/api.js';

export function draft(id: string, over: Partial<DraftPost> = {}): DraftPost {
  return {
    platform: 'x',
    sourceId: id,
    sourceUrl: `https://x.com/curator/status/${id}`,
    sourceHandle: 'curator',
    text: `Free UI kit ${id}\n\nhttps://github.com/a/${id}\n\nvia @curator`,
    credit: 'via_handle',
    links: [`https://github.com/a/${id}`],
    score: 0.5,
    createdAt: '2026-12-16T05:00:00.000Z',
    ...over,
  };
}

export interface Sent {
  chatId: number;
  text: string;
  keyboard?: Button[][] | undefined;
  messageId: number;
}

export function fakeTelegram() {
  const sent: Sent[] = [];
  const edits: { messageId: number; text: string; keyboard?: Button[][] | undefined }[] = [];
  const answers: { id: string; text?: string | undefined }[] = [];
  let nextId = 100;
  const api: TelegramApi = {
    async sendMessage(chatId, text, keyboard) {
      const messageId = nextId++;
      sent.push({ chatId, text, keyboard, messageId });
      return messageId;
    },
    async editMessage(_c, messageId, text, keyboard) {
      edits.push({ messageId, text, keyboard });
    },
    async answerCallback(id, text) {
      answers.push({ id, text });
    },
    async getUpdates() {
      return [] as Update[];
    },
  };
  return { api, sent, edits, answers };
}

export const OWNER = 4242;
export const click = (data: string, from = OWNER, messageId = 100): Update => ({
  update_id: 1,
  callback_query: { id: 'cb1', from: { id: from }, data, message: { message_id: messageId, chat: { id: OWNER } } },
});
export const say = (text: string, from = OWNER, replyTo?: number): Update => ({
  update_id: 2,
  message: { message_id: 7, from: { id: from }, chat: { id: OWNER }, text, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) },
});

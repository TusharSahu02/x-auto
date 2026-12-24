export interface Button {
  text: string;
  callback_data: string;
}

export class TelegramPollingConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TelegramPollingConflictError';
  }
}
export interface TgMessage {
  message_id: number;
  from?: { id: number };
  chat: { id: number };
  text?: string;
  reply_to_message?: { message_id: number };
}
export interface TgCallback {
  id: string;
  from: { id: number };
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}
export interface Update {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallback;
}

export interface TelegramApi {
  sendMessage(chatId: number, text: string, keyboard?: Button[][]): Promise<number>;
  editMessage(chatId: number, messageId: number, text: string, keyboard?: Button[][]): Promise<void>;
  answerCallback(id: string, text?: string): Promise<void>;
  getUpdates(offset: number, timeoutSec: number): Promise<Update[]>;
}

/** Telegram Bot API over fetch. Errors never include the request URL (it contains the bot token). */
export class HttpTelegramApi implements TelegramApi {
  constructor(
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async call<T>(method: string, body: object, timeoutMs = 15_000): Promise<T> {
    let res: Response;
    try {
      res = await this.fetchImpl(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error(`Telegram ${method} request failed (network)`);
    }
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: T; description?: string };
    if (!json.ok) {
      const description = json.description ?? String(res.status);
      if (method === 'getUpdates' && (res.status === 409 || /terminated by other getUpdates request/i.test(description))) {
        throw new TelegramPollingConflictError(`Telegram polling conflict: ${description}. Stop the other bot instance; only one process may call getUpdates for this bot token.`);
      }
      throw new Error(`Telegram ${method} failed: ${description}`);
    }
    return json.result as T;
  }

  async sendMessage(chatId: number, text: string, keyboard?: Button[][]): Promise<number> {
    const r = await this.call<{ message_id: number }>('sendMessage', {
      chat_id: chatId,
      text,
      ...(keyboard ? { reply_markup: { inline_keyboard: keyboard } } : {}),
    });
    return r.message_id;
  }

  async editMessage(chatId: number, messageId: number, text: string, keyboard?: Button[][]): Promise<void> {
    try {
      await this.call('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        reply_markup: { inline_keyboard: keyboard ?? [] },
      });
    } catch (err) {
      if (!/not modified/i.test((err as Error).message)) throw err;
    }
  }

  async answerCallback(id: string, text?: string): Promise<void> {
    await this.call('answerCallbackQuery', { callback_query_id: id, ...(text ? { text } : {}) });
  }

  async getUpdates(offset: number, timeoutSec: number): Promise<Update[]> {
    return this.call<Update[]>(
      'getUpdates',
      { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query'] },
      (timeoutSec + 10) * 1000,
    );
  }
}

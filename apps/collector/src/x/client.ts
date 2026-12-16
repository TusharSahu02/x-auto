import { refreshTokens } from './oauth.js';
import type { TokenStore } from './tokens.js';

export const TWEETS_URL = 'https://api.x.com/2/tweets';

export class XApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'XApiError';
  }
}

/** Everything the poster needs from X. Tests use a fake; production uses HttpXClient. */
export interface XClient {
  postTweet(text: string, opts?: { replyToId?: string }): Promise<{ id: string }>;
}

export interface HttpXClientOptions {
  clientId: string;
  clientSecret?: string | undefined;
  store: TokenStore;
  fetch?: typeof fetch;
  now?: () => number;
}

export class HttpXClient implements XClient {
  constructor(private readonly o: HttpXClientOptions) {}

  private async accessToken(forceRefresh: boolean): Promise<string> {
    const now = (this.o.now ?? Date.now)();
    let t = await this.o.store.load();
    if (!t) throw new XApiError(401, 'No X tokens found. Run: npm run x-auth', false);
    if (forceRefresh || t.expiresAt - now < 60_000) {
      t = await refreshTokens(t.refreshToken, { clientId: this.o.clientId, clientSecret: this.o.clientSecret, ...(this.o.fetch ? { fetch: this.o.fetch } : {}), now: () => now });
      await this.o.store.save(t);
    }
    return t.accessToken;
  }

  async postTweet(text: string, opts: { replyToId?: string } = {}): Promise<{ id: string }> {
    const f = this.o.fetch ?? fetch;
    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string;
      try {
        token = await this.accessToken(attempt === 1);
      } catch (err) {
        if (err instanceof XApiError) throw err;
        throw new XApiError(401, (err as Error).message, false);
      }
      let res: Response;
      try {
        res = await f(TWEETS_URL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, ...(opts.replyToId ? { reply: { in_reply_to_tweet_id: opts.replyToId } } : {}) }),
          signal: AbortSignal.timeout(20_000),
        });
      } catch {
        throw new XApiError(0, 'network error talking to X', true);
      }
      if (res.status === 401 && attempt === 0) continue; // token may have been revoked/rotated: refresh once and retry
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new XApiError(res.status, `X API ${res.status}: ${body.slice(0, 200)}`, res.status === 429 || res.status >= 500);
      }
      const json = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
      if (!json.data?.id) throw new XApiError(res.status, 'X response had no tweet id', false);
      return { id: json.data.id };
    }
    throw new XApiError(401, 'X rejected the token even after a refresh. Run: npm run x-auth', false);
  }
}

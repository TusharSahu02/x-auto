import { createHash, randomBytes } from 'node:crypto';

export const AUTH_URL = 'https://x.com/i/oauth2/authorize';
export const TOKEN_URL = 'https://api.x.com/2/oauth2/token';
export const SCOPES = 'tweet.read tweet.write users.read offline.access';

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  expiresAt: number;
}

export function challengeFor(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: challengeFor(verifier) };
}

export function buildAuthUrl(o: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const u = new URL(AUTH_URL);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', o.clientId);
  u.searchParams.set('redirect_uri', o.redirectUri);
  u.searchParams.set('scope', SCOPES);
  u.searchParams.set('state', o.state);
  u.searchParams.set('code_challenge', o.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}

export interface TokenRequestOptions {
  clientId: string;
  clientSecret?: string | undefined;
  fetch?: typeof fetch;
  now?: () => number;
}

async function tokenRequest(params: Record<string, string>, o: TokenRequestOptions, fallbackRefresh?: string): Promise<Tokens> {
  const f = o.fetch ?? fetch;
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (o.clientSecret) headers.Authorization = `Basic ${Buffer.from(`${o.clientId}:${o.clientSecret}`).toString('base64')}`;
  let res: Response;
  try {
    res = await f(TOKEN_URL, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ ...params, client_id: o.clientId }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new Error('X token request failed (network)');
  }
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; error?: string };
  if (!res.ok || !json.access_token) throw new Error(`X token request failed: ${res.status} ${json.error_description ?? json.error ?? ''}`.trim());
  const refreshToken = json.refresh_token ?? fallbackRefresh;
  if (!refreshToken) throw new Error('X did not return a refresh token (is the offline.access scope enabled?)');
  return { accessToken: json.access_token, refreshToken, expiresAt: (o.now ?? Date.now)() + (json.expires_in ?? 7200) * 1000 };
}

export function exchangeCode(code: string, verifier: string, redirectUri: string, o: TokenRequestOptions): Promise<Tokens> {
  return tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }, o);
}

/** X rotates refresh tokens: always persist the returned one. */
export function refreshTokens(refreshToken: string, o: TokenRequestOptions): Promise<Tokens> {
  return tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken }, o, refreshToken);
}

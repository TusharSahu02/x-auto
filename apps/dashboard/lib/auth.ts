import { createHash, timingSafeEqual } from 'node:crypto';
import { env, loadRootEnv } from './root';

export const COOKIE = 'xauto_session';

export const hashToken = (token: string): string => createHash('sha256').update(`x-auto-ui:${token}`).digest('hex');

const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function expectedValue(): string | null {
  loadRootEnv();
  const token = process.env.UI_TOKEN ?? '';
  return token.length >= 8 ? hashToken(token) : null;
}

export function tokenConfigured(): boolean {
  return expectedValue() !== null;
}

/** Compare the submitted login token without leaking timing. */
export function checkToken(token: string): boolean {
  const expected = expectedValue();
  return expected !== null && same(hashToken(token), expected);
}

export function cookieValue(): string | null {
  return expectedValue();
}

export function isAuthedCookie(value: string | null | undefined): boolean {
  const expected = expectedValue();
  return expected !== null && typeof value === 'string' && same(value, expected);
}

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

/** Local-only + same-origin check for mutating routes. */
export function requestAllowed(req: Request): boolean {
  const host = req.headers.get('host') ?? '';
  if (!LOCAL_HOST.test(host)) return false;
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== host) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export { env };

import type { RawPost } from '@x-auto/shared';

/** Resolves a short link (t.co) to its final destination, or null if it cannot. */
export type Resolver = (url: string) => Promise<string | null>;

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
const INTERNAL_HOST = /(^|\.)(x\.com|twitter\.com|t\.co)$/i;
const TRACKING_PARAM = /^(utm_.*|fbclid|gclid|ref_src|igshid)$/i;

export function extractUrls(text: string): string[] {
  return (text.match(URL_RE) ?? []).map((u) => u.replace(/[….,;:!?]+$/u, ''));
}

/** Strips tracking params and fragments. Returns null for non-http(s) or unparseable input. */
export function cleanUrl(input: string): string | null {
  try {
    const u = new URL(input);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAM.test(k)) u.searchParams.delete(k);
    const s = u.toString();
    return u.pathname === '/' && !u.search ? s.replace(/\/$/, '') : s;
  } catch {
    return null;
  }
}

/** Short human label, e.g. https://www.github.com/a/b/ -> github.com/a/b */
export function linkLabel(url: string): string {
  const u = new URL(url);
  return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}`;
}

export function isInternalHost(url: string): boolean {
  try {
    return INTERNAL_HOST.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

function isShortLink(url: string): boolean {
  try {
    return new URL(url).hostname === 't.co';
  } catch {
    return false;
  }
}

/** Follows t.co redirects without downloading the destination page (HEAD, manual redirects). */
export const defaultResolver: Resolver = async (url) => {
  let current = url;
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetch(current, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'x-auto-link-resolver/0.1' },
      signal: AbortSignal.timeout(8000),
    });
    const loc = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !loc) return null;
    current = new URL(loc, current).toString();
    if (!isShortLink(current)) return current;
  }
  return null;
};

export interface EnrichOptions {
  resolver: Resolver;
  maxLinks: number;
  blockedDomains?: string[];
  concurrency?: number;
}

/**
 * Resolves every t.co link in each post. In the returned post:
 *  - `links` = external final URLs (internal x.com/t.co and blocked domains removed, tracking stripped, capped)
 *  - `text`  = original text with each link replaced by a short label (github.com/a/b), so the LLM sees
 *              what each link is, and no raw URL can leak into a rewrite.
 */
export async function enrichLinks(posts: RawPost[], o: EnrichOptions): Promise<RawPost[]> {
  const cache = new Map<string, Promise<string | null>>();
  const resolve = (u: string): Promise<string | null> => {
    let p = cache.get(u);
    if (!p) {
      p = isShortLink(u) ? o.resolver(u).catch(() => null) : Promise.resolve(u);
      cache.set(u, p);
    }
    return p;
  };
  const blocked = (o.blockedDomains ?? []).map((d) => d.toLowerCase().replace(/^www\./, ''));
  const isBlocked = (url: string) => {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return blocked.some((b) => host === b || host.endsWith(`.${b}`));
  };

  const enrichOne = async (p: RawPost): Promise<RawPost> => {
    const links: string[] = [];
    let text = p.text;
    for (const raw of extractUrls(p.text)) {
      const resolved = await resolve(raw);
      const cleaned = resolved ? cleanUrl(resolved) : null;
      const ok = cleaned !== null && !isInternalHost(cleaned) && !isBlocked(cleaned);
      const label = ok ? linkLabel(cleaned) : '';
      text = text.split(`${raw}…`).join(label).split(raw).join(label);
      if (ok && !links.includes(cleaned)) links.push(cleaned);
    }
    text = text.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    return { ...p, text, links: links.slice(0, o.maxLinks) };
  };

  const step = o.concurrency ?? 4;
  const out: RawPost[] = [];
  for (let i = 0; i < posts.length; i += step) {
    out.push(...(await Promise.all(posts.slice(i, i + step).map(enrichOne))));
  }
  return out;
}

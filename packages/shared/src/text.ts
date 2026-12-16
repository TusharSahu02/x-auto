const TWEET_URL_LENGTH = 23;

/** Length as X counts it: every URL counts as 23 characters, whatever its real length. */
export function tweetLength(text: string): number {
  return text.replace(/https?:\/\/\S+/g, 'x'.repeat(TWEET_URL_LENGTH)).length;
}

/** Lowercase word tokens, with URLs stripped. */
export function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Token-set Jaccard similarity, 0..1. Two empty strings count as identical. */
export function jaccard(a: string, b: string): number {
  const A = new Set(tokenize(a));
  const B = new Set(tokenize(b));
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Normalized Levenshtein similarity, 0..1 (inputs capped at 2000 chars). */
export function levenshteinSimilarity(a: string, b: string): number {
  const s = a.toLowerCase().slice(0, 2000);
  const t = b.toLowerCase().slice(0, 2000);
  if (s === t) return 1;
  if (s.length === 0 || t.length === 0) return 0;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i++) {
    const cur = [i];
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      cur[j] = Math.min((cur[j - 1] ?? 0) + 1, (prev[j] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    prev = cur;
  }
  const dist = prev[t.length] ?? Math.max(s.length, t.length);
  return 1 - dist / Math.max(s.length, t.length);
}

/** Combined similarity used by dedupe and the anti-copy gate: the higher of the two measures. */
export function similarity(a: string, b: string): number {
  return Math.max(jaccard(a, b), levenshteinSimilarity(a, b));
}

const TRACKING_PARAMS = /^(utm_.*|fbclid|gclid|ref|ref_src|source|mc_cid|mc_eid)$/i;

/** Canonical form of a URL for dedupe: lowercase host, no www, no tracking params, no hash. */
export function normalizeUrl(input: string): string {
  try {
    const u = new URL(input);
    u.hash = '';
    u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
    for (const key of [...u.searchParams.keys()]) {
      if (TRACKING_PARAMS.test(key)) u.searchParams.delete(key);
    }
    u.searchParams.sort();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    const qs = u.searchParams.toString();
    return `${u.protocol}//${u.host}${path}${qs ? `?${qs}` : ''}`;
  } catch {
    return input.trim();
  }
}

/** Last non-empty path segment of a profile URL, without a leading @. e.g. https://x.com/foo -> foo */
export function handleFromUrl(url: string): string {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    const last = parts[parts.length - 1] ?? '';
    return last.replace(/^@/, '').toLowerCase();
  } catch {
    return url.replace(/^@/, '').toLowerCase();
  }
}

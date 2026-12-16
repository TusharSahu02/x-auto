const NUMBER_RE = /\d+(?:[.,]\d+)*(?:\s?(?:%|[kKmMbB]\b|x\b))?/g;

/** Canonical token for comparison: no commas, no spaces, lowercase. "1,200 K" -> "1200k". */
function canon(token: string): string {
  return token.replace(/[,\s]/g, '').toLowerCase();
}

/**
 * Numbers that matter for fact checking. Plain integers 0..10 (e.g. "3 ways") are ignored
 * because rewriting commonly drops or adds them without changing any claim.
 */
export function significantNumbers(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.replace(/https?:\/\/\S+/g, ' ').matchAll(NUMBER_RE)) {
    const c = canon(m[0]);
    if (/^\d+$/.test(c) && Number(c) <= 10) continue;
    out.add(c);
  }
  return out;
}

export interface FactCheck {
  ok: boolean;
  /** numbers present in the source but absent from the rewrite */
  missing: string[];
  /** numbers present in the rewrite but absent from the source */
  invented: string[];
}

/** Numbers in the source must survive the rewrite, and the rewrite must not add new ones. */
export function checkFacts(source: string, rewrite: string): FactCheck {
  const src = significantNumbers(source);
  const out = significantNumbers(rewrite);
  const missing = [...src].filter((n) => !out.has(n));
  const invented = [...out].filter((n) => !src.has(n));
  return { ok: missing.length === 0 && invented.length === 0, missing, invented };
}

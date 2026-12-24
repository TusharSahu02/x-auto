import Database from 'better-sqlite3';
import { normalizeUrl, similarity, type RawPost } from '@x-auto/shared';

/** Local cache of posts already processed. Authoritative uniqueness lives in D1 (M4). */
export class SeenStore {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS seen (
        platform TEXT NOT NULL,
        source_id TEXT NOT NULL,
        url_norm TEXT NOT NULL,
        first_seen TEXT NOT NULL,
        PRIMARY KEY (platform, source_id)
      );
      CREATE INDEX IF NOT EXISTS idx_seen_url ON seen (url_norm);
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  /** Seen source identifiers and URLs are temporary dedupe state, not a permanent archive. */
  pruneBefore(cutoffIso: string): number {
    return this.db.prepare('DELETE FROM seen WHERE first_seen < ?').run(cutoffIso).changes;
  }

  /** Small key/value state shared by collector runs (e.g. x_backfill_done). */
  getMeta(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  hasId(platform: string, sourceId: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM seen WHERE platform = ? AND source_id = ?').get(platform, sourceId);
  }

  hasUrl(url: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM seen WHERE url_norm = ?').get(normalizeUrl(url));
  }

  markSeen(posts: RawPost[], now = new Date()): void {
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO seen (platform, source_id, url_norm, first_seen) VALUES (?, ?, ?, ?)',
    );
    const tx = this.db.transaction((items: RawPost[]) => {
      for (const p of items) {
        stmt.run(p.platform, p.sourceId, normalizeUrl(p.url), now.toISOString());
        // remember shared resources too, so the same link is not posted twice
        for (const l of p.links ?? []) stmt.run('link', normalizeUrl(l), normalizeUrl(l), now.toISOString());
      }
    });
    tx(posts);
  }

  close(): void {
    this.db.close();
  }
}

export const NEAR_DUPLICATE_THRESHOLD = 0.8;

/**
 * Removes (1) posts already seen by (platform, id) or URL, (2) same-URL duplicates in this batch,
 * (3) near-duplicate texts in this batch (similarity > 0.8). Earlier items in `posts` win,
 * so pass them sorted best-first if you care which survives.
 */
export function dedupePosts(posts: RawPost[], store: SeenStore): RawPost[] {
  const kept: RawPost[] = [];
  const urls = new Set<string>();

  for (const p of posts) {
    if (store.hasId(p.platform, p.sourceId)) continue;
    const url = normalizeUrl(p.url);
    if (store.hasUrl(p.url) || urls.has(url)) continue;
    if (kept.some((k) => similarity(k.text, p.text) > NEAR_DUPLICATE_THRESHOLD)) continue;
    urls.add(url);
    kept.push(p);
  }
  return kept;
}

import Database from 'better-sqlite3';
import { rawPostSchema, type RawPost } from '@x-auto/shared';

interface Row {
  platform: string;
  source_id: string;
  author_handle: string;
  url: string;
  text: string;
  created_at: string;
  metrics: string;
  media: string;
  is_reply: number;
  is_repost: number;
  links: string | null;
}

const toPost = (r: Row): RawPost | null => {
  let metrics: unknown = {};
  let media: unknown = [];
  let links: unknown;
  try {
    metrics = JSON.parse(r.metrics);
    media = JSON.parse(r.media);
    if (r.links) links = JSON.parse(r.links);
  } catch {
    return null;
  }

  const parsed = rawPostSchema.safeParse({
    platform: r.platform,
    sourceId: r.source_id,
    authorHandle: r.author_handle,
    url: r.url,
    text: r.text,
    createdAt: r.created_at,
    metrics,
    media,
    isReply: r.is_reply === 1,
    isRepost: r.is_repost === 1,
    ...(links !== undefined ? { links } : {}),
  });
  return parsed.success ? parsed.data : null;
};

/**
 * Store of every post fetched from sources (including replies/reposts and media metadata for reference).
 * The feed uses it so a one-time 7-day X backfill remains available over later 1-day incremental runs.
 * Nothing here is ever posted directly: posts still go through filter -> rank -> rewrite -> approval.
 */
export class ArchiveStore {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS archive (
        platform TEXT NOT NULL,
        source_id TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        url TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        metrics TEXT NOT NULL,
        media TEXT NOT NULL,
        is_reply INTEGER NOT NULL DEFAULT 0,
        is_repost INTEGER NOT NULL DEFAULT 0,
        links TEXT,
        fetched_at TEXT NOT NULL,
        PRIMARY KEY (platform, source_id)
      );
      CREATE INDEX IF NOT EXISTS idx_archive_platform_created ON archive (platform, created_at DESC);
    `);
  }

  /** Insert new posts or refresh their text/metrics; original fetched_at is kept. */
  upsert(posts: RawPost[], fetchedAt = new Date()): number {
    const stmt = this.db.prepare(`
      INSERT INTO archive (platform, source_id, author_handle, url, text, created_at, metrics, media, is_reply, is_repost, links, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(platform, source_id) DO UPDATE SET
        author_handle = excluded.author_handle,
        url = excluded.url,
        text = excluded.text,
        created_at = excluded.created_at,
        metrics = excluded.metrics,
        media = excluded.media,
        is_reply = excluded.is_reply,
        is_repost = excluded.is_repost,
        links = excluded.links
    `);
    const tx = this.db.transaction((items: RawPost[]) => {
      for (const p of items) {
        stmt.run(
          p.platform,
          p.sourceId,
          p.authorHandle,
          p.url,
          p.text,
          p.createdAt,
          JSON.stringify(p.metrics),
          JSON.stringify(p.media),
          p.isReply ? 1 : 0,
          p.isRepost ? 1 : 0,
          p.links?.length ? JSON.stringify(p.links) : null,
          fetchedAt.toISOString(),
        );
      }
    });
    tx(posts);
    return posts.length;
  }

  /** Stored posts for a platform created at/after `sinceIso` (newest first). Malformed rows are skipped. */
  recentSince(platform: string, sinceIso: string, limit = 500): RawPost[] {
    const rows = this.db
      .prepare('SELECT * FROM archive WHERE platform = ? AND created_at >= ? ORDER BY created_at DESC LIMIT ?')
      .all(platform, sinceIso, limit) as Row[];
    return rows.map(toPost).filter((p): p is RawPost => p !== null);
  }

  count(platform?: string): number {
    const r = platform
      ? (this.db.prepare('SELECT COUNT(*) AS n FROM archive WHERE platform = ?').get(platform) as { n: number })
      : (this.db.prepare('SELECT COUNT(*) AS n FROM archive').get() as { n: number });
    return r.n;
  }

  /** Enforce the short-lived source-content policy on every collector run. */
  pruneBefore(cutoffIso: string): number {
    return this.db.prepare('DELETE FROM archive WHERE fetched_at < ? OR created_at < ?').run(cutoffIso, cutoffIso).changes;
  }

  close(): void {
    this.db.close();
  }
}

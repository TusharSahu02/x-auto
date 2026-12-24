import Database from 'better-sqlite3';
import type { DraftPost } from '@x-auto/shared';

export type Status = 'pending_approval' | 'approved' | 'posted' | 'rejected' | 'expired' | 'failed';

export interface QueueItem {
  id: number;
  platform: string;
  sourceId: string;
  sourceUrl: string;
  sourceHandle: string;
  text: string;
  links: string[];
  score: number;
  status: Status;
  telegramMessageId: number | null;
  tweetId: string | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  approvedAt: string | null;
  postedAt: string | null;
  expiresAt: string;
}

interface Row {
  id: number;
  platform: string;
  source_id: string;
  source_url: string;
  source_handle: string;
  text: string;
  links: string | null;
  score: number;
  status: Status;
  telegram_message_id: number | null;
  tweet_id: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
  approved_at: string | null;
  posted_at: string | null;
  expires_at: string;
}

const toItem = (r: Row): QueueItem => ({
  id: r.id,
  platform: r.platform,
  sourceId: r.source_id,
  sourceUrl: r.source_url,
  sourceHandle: r.source_handle,
  text: r.text,
  links: r.links ? (JSON.parse(r.links) as string[]) : [],
  score: r.score,
  status: r.status,
  telegramMessageId: r.telegram_message_id,
  tweetId: r.tweet_id,
  error: r.error,
  attempts: r.attempts,
  createdAt: r.created_at,
  approvedAt: r.approved_at,
  postedAt: r.posted_at,
  expiresAt: r.expires_at,
});

/**
 * Local queue. The only way an item reaches status "approved" is approve(), which the Telegram bot
 * calls after the owner taps Approve. Nothing else in the codebase may set that status.
 */
export class QueueStore {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL'); // the bot, the collector and the UI share this file
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        platform TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_url TEXT NOT NULL,
        source_handle TEXT NOT NULL,
        text TEXT NOT NULL,
        links TEXT,
        score REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending_approval',
        telegram_message_id INTEGER,
        tweet_id TEXT,
        error TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        approved_at TEXT,
        posted_at TEXT,
        expires_at TEXT NOT NULL,
        UNIQUE (platform, source_id)
      );
      CREATE INDEX IF NOT EXISTS idx_queue_status ON queue (status, score DESC);
      CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
  }

  /** Returns the new id, or null if this (platform, source_id) is already queued. Always starts unapproved. */
  enqueue(d: DraftPost, expiresAt: string, now: Date): number | null {
    const r = this.db
      .prepare(
        `INSERT OR IGNORE INTO queue (platform, source_id, source_url, source_handle, text, links, score, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(d.platform, d.sourceId, d.sourceUrl, d.sourceHandle, d.text, d.links?.length ? JSON.stringify(d.links) : null, d.score, now.toISOString(), expiresAt);
    return r.changes === 1 ? Number(r.lastInsertRowid) : null;
  }

  get(id: number): QueueItem | null {
    const r = this.db.prepare('SELECT * FROM queue WHERE id = ?').get(id) as Row | undefined;
    return r ? toItem(r) : null;
  }

  list(statuses: Status[], limit: number): QueueItem[] {
    const marks = statuses.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM queue WHERE status IN (${marks}) ORDER BY id DESC LIMIT ?`).all(...statuses, limit) as Row[];
    return rows.map(toItem);
  }

  /** A live or posted item that already shares this link (rejected/expired/failed ones do not count). */
  findByLink(link: string): QueueItem | null {
    const r = this.db
      .prepare(`SELECT * FROM queue WHERE links LIKE ? AND status IN ('pending_approval', 'approved', 'posted') LIMIT 1`)
      .get(`%${JSON.stringify(link)}%`) as Row | undefined;
    return r ? toItem(r) : null;
  }

  recentTexts(limit: number): string[] {
    const rows = this.db.prepare(`SELECT text FROM queue WHERE status IN ('posted', 'approved') ORDER BY id DESC LIMIT ?`).all(limit) as { text: string }[];
    return rows.map((r) => r.text);
  }

  findByTelegramMessage(messageId: number): QueueItem | null {
    const r = this.db.prepare('SELECT * FROM queue WHERE telegram_message_id = ?').get(messageId) as Row | undefined;
    return r ? toItem(r) : null;
  }

  setTelegramMessage(id: number, messageId: number): void {
    this.db.prepare('UPDATE queue SET telegram_message_id = ? WHERE id = ?').run(messageId, id);
  }

  unsent(): QueueItem[] {
    const rows = this.db.prepare(`SELECT * FROM queue WHERE status = 'pending_approval' AND telegram_message_id IS NULL ORDER BY id`).all() as Row[];
    return rows.map(toItem);
  }

  /** pending_approval -> approved. False if already handled or expired. */
  approve(id: number, now: Date): boolean {
    const r = this.db
      .prepare(`UPDATE queue SET status = 'approved', approved_at = ? WHERE id = ? AND status = 'pending_approval' AND expires_at > ?`)
      .run(now.toISOString(), id, now.toISOString());
    return r.changes === 1;
  }

  reject(id: number): boolean {
    return this.db.prepare(`UPDATE queue SET status = 'rejected' WHERE id = ? AND status IN ('pending_approval', 'approved')`).run(id).changes === 1;
  }

  /** Editing is only allowed before approval; an edited draft must be approved again. */
  updateText(id: number, text: string): boolean {
    return this.db.prepare(`UPDATE queue SET text = ? WHERE id = ? AND status = 'pending_approval'`).run(text, id).changes === 1;
  }

  nextApproved(now: Date): QueueItem | null {
    const r = this.db
      .prepare(`SELECT * FROM queue WHERE status = 'approved' AND expires_at > ? ORDER BY score DESC, id ASC LIMIT 1`)
      .get(now.toISOString()) as Row | undefined;
    return r ? toItem(r) : null;
  }

  approvedWaiting(now: Date): QueueItem[] {
    const rows = this.db.prepare(`SELECT * FROM queue WHERE status = 'approved' AND expires_at > ? ORDER BY score DESC, id ASC`).all(now.toISOString()) as Row[];
    return rows.map(toItem);
  }

  expireOld(now: Date): number {
    return this.db
      .prepare(`UPDATE queue SET status = 'expired' WHERE status IN ('pending_approval', 'approved') AND expires_at <= ?`)
      .run(now.toISOString()).changes;
  }

  markPosted(id: number, tweetId: string, now: Date): void {
    this.db.prepare(`UPDATE queue SET status = 'posted', tweet_id = ?, posted_at = ?, error = NULL WHERE id = ?`).run(tweetId, now.toISOString(), id);
  }

  recordAttempt(id: number, error: string): number {
    this.db.prepare('UPDATE queue SET attempts = attempts + 1, error = ? WHERE id = ?').run(error, id);
    return this.get(id)?.attempts ?? 0;
  }

  markFailed(id: number, error: string): void {
    this.db.prepare(`UPDATE queue SET status = 'failed', error = ? WHERE id = ?`).run(error, id);
  }

  /** Restore drafts failed only because X had no API credits; they remain owner-approved. */
  restoreBillingFailures(): number {
    return this.db.prepare(`UPDATE queue SET status = 'approved', error = NULL, attempts = 0 WHERE status = 'failed' AND error LIKE '%credits depleted%'`).run().changes;
  }

  postedTimesSince(iso: string): string[] {
    const rows = this.db.prepare(`SELECT posted_at FROM queue WHERE status = 'posted' AND posted_at >= ?`).all(iso) as { posted_at: string }[];
    return rows.map((r) => r.posted_at);
  }

  lastPostedAt(): string | null {
    const r = this.db.prepare(`SELECT MAX(posted_at) AS t FROM queue WHERE status = 'posted'`).get() as { t: string | null };
    return r.t;
  }

  counts(): Record<string, number> {
    const rows = this.db.prepare('SELECT status, COUNT(*) AS n FROM queue GROUP BY status').all() as { status: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.status, r.n]));
  }

  getKv(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  deleteKv(key: string): void {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key);
  }

  close(): void {
    this.db.close();
  }
}

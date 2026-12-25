import { tweetLength } from '../../../packages/shared/src/text.js';

export interface Env {
  DB: D1Database;
  PUSH_TOKEN: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_OWNER_ID: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  DASHBOARD_SECRET: string;
  SESSION_SECRET: string;
  GH_ACTIONS_TOKEN: string;
}

type Draft = {
  platform: string; sourceId: string; sourceUrl: string; sourceHandle: string;
  text: string; threadParts?: string[]; links?: string[]; score: number;
};

interface TelegramUpdate {
  callback_query?: {
    id: string;
    data?: string;
    from?: { id: number };
    message?: { chat: { id: number }; message_id: number };
  };
  message?: {
    from?: { id: number };
    text?: string;
    chat: { id: number };
    reply_to_message?: { text?: string };
  };
}

interface QueueDbRow {
  id: number;
  platform: string;
  source_id: string;
  source_url: string;
  source_handle: string;
  text: string;
  thread_parts: string | null;
  links: string | null;
  score: number;
  status: string;
  telegram_message_id: number | null;
  created_at: string;
  expires_at: string;
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const nowIso = () => new Date().toISOString();
const sevenDaysAgo = () => new Date(Date.now() - 7 * 86_400_000).toISOString();
const secureEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
};

async function hmac(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sessionCookie(env: Env): Promise<string> {
  const expires = String(Date.now() + 30 * 86_400_000);
  return `${expires}.${await hmac(env.SESSION_SECRET, expires)}`;
}

async function authed(request: Request, env: Env): Promise<boolean> {
  const raw = request.headers.get('Cookie')?.split(';').map(x => x.trim()).find(x => x.startsWith('xauto_session='))?.slice('xauto_session='.length);
  if (!raw) return false;
  const [expires, signature] = raw.split('.');
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  return secureEqual(signature, await hmac(env.SESSION_SECRET, expires));
}

async function telegram(env: Env, method: string, body: unknown): Promise<{ message_id?: number }> {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json() as { ok?: boolean; result?: unknown; description?: string };
  if (!response.ok || !data.ok) throw new Error(data.description ?? `Telegram ${method} failed`);
  return (data.result ?? {}) as { message_id?: number };
}

async function notifyDraft(env: Env, draft: Draft, id: number, expiresAt: string): Promise<void> {
  const parts = draft.threadParts?.length ? draft.threadParts : [draft.text];
  const body = [
    `🧵 ${parts.length > 1 ? `Thread · ${parts.length} parts` : 'Single post'}`,
    `#${id} · ${draft.platform} · score ${draft.score.toFixed(1)}`,
    draft.sourceUrl,
    '',
    ...parts.flatMap((part, i) => [`${parts.length > 1 ? `${i + 1}/${parts.length} · ` : ''}${part}`, '']),
    `Expires: ${expiresAt}`,
  ].join('\n').slice(0, 3900);
  const result = await telegram(env, 'sendMessage', {
    chat_id: Number(env.TELEGRAM_OWNER_ID), text: body,
    reply_markup: { inline_keyboard: [[
      { text: 'Approve', callback_data: `a:${id}` },
      { text: 'Reject', callback_data: `r:${id}` },
    ]] },
    disable_web_page_preview: true,
  });
  if (result.message_id) await env.DB.prepare('UPDATE queue SET telegram_message_id = ? WHERE id = ?').bind(result.message_id, id).run();
}

async function queuePush(request: Request, env: Env): Promise<Response> {
  if (!secureEqual(request.headers.get('Authorization') ?? '', `Bearer ${env.PUSH_TOKEN}`)) return json({ ok: false, error: 'Unauthorized' }, 401);
  let body: { drafts?: Draft[] };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'Invalid JSON' }, 400); }
  if (!Array.isArray(body.drafts) || body.drafts.length > 50) return json({ ok: false, error: 'drafts must be an array of at most 50 items' }, 400);
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
  let accepted = 0; let duplicates = 0; const errors: string[] = [];
  for (const d of body.drafts) {
    if (!d || typeof d.text !== 'string' || !d.text.trim() || typeof d.sourceId !== 'string' || typeof d.sourceUrl !== 'string') { errors.push('Skipped invalid draft'); continue; }
    const seen = await env.DB.prepare('SELECT 1 AS found FROM seen WHERE platform = ? AND source_id = ? AND seen_at > ?')
      .bind(d.platform, d.sourceId, sevenDaysAgo()).first<{ found: number }>();
    if (seen) { duplicates++; continue; }
    const result = await env.DB.prepare(`INSERT OR IGNORE INTO queue
      (platform, source_id, source_url, source_handle, text, thread_parts, links, score, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(d.platform, d.sourceId, d.sourceUrl, d.sourceHandle ?? '', d.text,
        d.threadParts?.length ? JSON.stringify(d.threadParts) : null,
        d.links?.length ? JSON.stringify(d.links) : null, Number(d.score) || 0, createdAt, expiresAt).run();
    if (!result.meta.changes) { duplicates++; continue; }
    await env.DB.prepare('INSERT INTO seen (platform, source_id, normalized_url, seen_at) VALUES (?, ?, ?, ?) ON CONFLICT(platform, source_id) DO UPDATE SET normalized_url = excluded.normalized_url, seen_at = excluded.seen_at')
      .bind(d.platform, d.sourceId, d.sourceUrl, createdAt).run();
    accepted++;
    const id = Number(result.meta.last_row_id);
    try { await notifyDraft(env, d, id, expiresAt); }
    catch (error) { errors.push(`Draft #${id} saved; Telegram notification failed: ${(error as Error).message}`); }
  }
  return json({ ok: true, accepted, duplicates, errors });
}

async function telegramWebhook(request: Request, env: Env): Promise<Response> {
  if (!secureEqual(request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false }, 403);
  const update = await request.json() as TelegramUpdate;
  const callback = update.callback_query;
  if (callback) {
    if (String(callback.from?.id) !== env.TELEGRAM_OWNER_ID) {
      await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'Not authorized' });
      return json({ ok: true });
    }
    const match = /^(a|r|p):(\d+)$/.exec(String(callback.data ?? ''));
    if (!match) return json({ ok: true });
    if (!callback.message) {
      await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'This action is unavailable here.' });
      return json({ ok: true });
    }
    const id = Number(match[2]); const action = match[1]; const now = nowIso();
    const item = await env.DB.prepare('SELECT * FROM queue WHERE id = ?').bind(id).first<QueueDbRow>();
    if (!item) {
      await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'This draft has already been removed.' });
      return json({ ok: true });
    }
    if (action === 'a') {
      if (item.expires_at <= now) {
        await env.DB.prepare('DELETE FROM queue WHERE id = ?').bind(id).run();
        await telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: `⌛ Draft #${id} expired and was deleted.` });
        await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'Draft expired and was deleted.' });
      } else if (item.status === 'pending_approval' || item.status === 'approved') {
        if (item.status === 'pending_approval') {
        await env.DB.prepare("UPDATE queue SET status = 'approved', approved_at = ? WHERE id = ?").bind(now, id).run();
        }
        await telegram(env, 'editMessageReplyMarkup', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, reply_markup: { inline_keyboard: [[{ text: 'Mark published after manual posting', callback_data: `p:${id}` }]] } });
        await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: item.status === 'approved' ? 'Already approved. Publish manually on X.' : 'Approved. Publish manually on X.' });
      } else {
        await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'This draft is no longer available.' });
      }
    } else if (action === 'r') {
      await env.DB.prepare('DELETE FROM queue WHERE id = ?').bind(id).run();
      await telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: `❌ Draft #${id} rejected and deleted.` });
      await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'Rejected and deleted.' });
    } else if (action === 'p') {
      if (item.status !== 'approved') return json({ ok: true });
      await env.DB.prepare('DELETE FROM queue WHERE id = ?').bind(id).run();
      await telegram(env, 'editMessageText', { chat_id: callback.message.chat.id, message_id: callback.message.message_id, text: `✅ Draft #${id} marked published. Content deleted from storage.` });
      await telegram(env, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'Marked published; draft deleted.' });
    }
  }
  const message = update.message;
  if (message?.from && String(message.from.id) === env.TELEGRAM_OWNER_ID && typeof message.text === 'string' && message.reply_to_message) {
    const idMatch = /#(\d+)/.exec(message.reply_to_message.text ?? '');
    if (idMatch) {
      const id = Number(idMatch[1]); const text = message.text.trim();
      const weight = tweetLength(text);
      if (!text || weight > 280) await telegram(env, 'sendMessage', { chat_id: message.chat.id, text: `Edit must be 1–280 weighted characters (received ${weight}).` });
      else {
        const item = await env.DB.prepare("SELECT id, platform, source_url, telegram_message_id FROM queue WHERE id = ? AND status = 'pending_approval'").bind(id).first<{ id: number; platform: string; source_url: string; telegram_message_id: number | null }>();
        const result = await env.DB.prepare("UPDATE queue SET text = ?, thread_parts = NULL WHERE id = ? AND status = 'pending_approval'").bind(text, id).run();
        if (result.meta.changes && item?.telegram_message_id) {
          await telegram(env, 'editMessageText', { chat_id: message.chat.id, message_id: item.telegram_message_id, text: `✏️ Updated draft #${id} · ${item.platform}\n${item.source_url}\n\n${text}`, reply_markup: { inline_keyboard: [[{ text: 'Approve', callback_data: `a:${id}` }, { text: 'Reject', callback_data: `r:${id}` }]] }, disable_web_page_preview: true });
        }
        await telegram(env, 'sendMessage', { chat_id: message.chat.id, text: result.meta.changes ? `✏️ Draft #${id} updated. Use the dashboard or reply flow to approve it.` : 'That draft is no longer editable.' });
      }
    }
  }
  return json({ ok: true });
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  if (url.pathname === '/api/queue' && request.method === 'POST') return queuePush(request, env);
  if (url.pathname === '/api/login' && request.method === 'POST') {
    const body = await request.json() as { token?: string };
    if (!secureEqual(body.token ?? '', env.DASHBOARD_SECRET)) return json({ ok: false, error: 'Wrong token' }, 401);
    const cookie = await sessionCookie(env);
    const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
    return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': `xauto_session=${cookie}; HttpOnly${secure}; SameSite=Strict; Path=/; Max-Age=2592000` } });
  }
  if (url.pathname === '/api/logout' && request.method === 'POST') return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json', 'set-cookie': 'xauto_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' } });
  if (!(await authed(request, env))) return json({ ok: false, error: 'Unauthorized' }, 401);
  if (url.pathname === '/api/collector/trigger' && request.method === 'POST') {
    if (!env.GH_ACTIONS_TOKEN) return json({ ok: false, error: 'Manual collection is not configured. Add GH_ACTIONS_TOKEN to the Worker secrets.' }, 503);
    const response = await fetch('https://api.github.com/repos/TusharSahu02/x-auto/actions/workflows/collect.yml/dispatches', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref: 'main' }),
    });
    if (!response.ok) {
      const details = await response.json().catch(() => ({})) as { message?: string };
      return json({ ok: false, error: details.message ?? `GitHub Actions dispatch failed (${response.status})` }, 502);
    }
    return json({ ok: true, message: 'Collection workflow queued. New drafts will appear here after it finishes.' }, 202);
  }
  if (url.pathname === '/api/state' && request.method === 'GET') {
    const result = await env.DB.prepare("SELECT id, platform, source_url AS sourceUrl, source_handle AS sourceHandle, text, thread_parts AS threadParts, links, score, status, created_at AS createdAt, expires_at AS expiresAt FROM queue WHERE expires_at > ? ORDER BY id DESC LIMIT 100").bind(nowIso()).all<{ id: number; platform: string; sourceUrl: string; sourceHandle: string; text: string; threadParts: string | null; links: string | null; score: number; status: string; createdAt: string; expiresAt: string }>();
    const counts = await env.DB.prepare('SELECT status, COUNT(*) AS count FROM queue GROUP BY status').all<{ status: string; count: number }>();
    const items = result.results.map((row) => ({ ...row, links: row.links ? JSON.parse(row.links) as string[] : [], threadParts: row.threadParts ? JSON.parse(row.threadParts) as string[] : [] }));
    return json({ ok: true, state: {
      now: nowIso(),
      queue: {
        pending: items.filter((item) => item.status === 'pending_approval'),
        approved: items.filter((item) => item.status === 'approved'),
        recent: [],
      },
      counts: Object.fromEntries(counts.results.map((r) => [r.status, r.count])),
      retentionDays: 7,
      publishingMode: 'manual',
    } });
  }
  if (url.pathname === '/api/action' && request.method === 'POST') {
    const body = await request.json() as { action?: string; payload?: { id?: number; text?: string } };
    const id = Number(body.payload?.id);
    if (!Number.isInteger(id) || id <= 0) return json({ ok: false, error: 'Invalid draft id' }, 400);
    if (body.action === 'queue.reject') {
      const item = await env.DB.prepare('SELECT telegram_message_id FROM queue WHERE id = ?').bind(id).first<{ telegram_message_id: number | null }>();
      await env.DB.prepare('DELETE FROM queue WHERE id = ?').bind(id).run();
      if (item?.telegram_message_id) await telegram(env, 'deleteMessage', { chat_id: Number(env.TELEGRAM_OWNER_ID), message_id: item.telegram_message_id }).catch(() => undefined);
      return json({ ok: true, message: `Rejected and deleted #${id}.` });
    }
    if (body.action === 'queue.approve') {
      const item = await env.DB.prepare("SELECT telegram_message_id FROM queue WHERE id = ? AND status = 'pending_approval'").bind(id).first<{ telegram_message_id: number | null }>();
      const result = await env.DB.prepare("UPDATE queue SET status = 'approved', approved_at = ? WHERE id = ? AND status = 'pending_approval' AND expires_at > ?").bind(nowIso(), id, nowIso()).run();
      if (result.meta.changes && item?.telegram_message_id) await telegram(env, 'editMessageReplyMarkup', { chat_id: Number(env.TELEGRAM_OWNER_ID), message_id: item.telegram_message_id, reply_markup: { inline_keyboard: [[{ text: 'Mark published after manual posting', callback_data: `p:${id}` }]] } }).catch(() => undefined);
      return result.meta.changes ? json({ ok: true, message: `Approved #${id}. Publish manually on X.` }) : json({ ok: false, error: 'Draft unavailable or expired' }, 409);
    }
    if (body.action === 'queue.published') {
      const item = await env.DB.prepare("SELECT telegram_message_id FROM queue WHERE id = ? AND status = 'approved'").bind(id).first<{ telegram_message_id: number | null }>();
      const result = await env.DB.prepare("DELETE FROM queue WHERE id = ? AND status = 'approved'").bind(id).run();
      if (result.meta.changes && item?.telegram_message_id) await telegram(env, 'deleteMessage', { chat_id: Number(env.TELEGRAM_OWNER_ID), message_id: item.telegram_message_id }).catch(() => undefined);
      return result.meta.changes ? json({ ok: true, message: `Published #${id}; content deleted.` }) : json({ ok: false, error: 'Draft is not approved' }, 409);
    }
    if (body.action === 'queue.edit') {
      const text = (body.payload?.text ?? '').trim();
      if (!text || tweetLength(text) > 280) return json({ ok: false, error: `Text must be 1–280 weighted characters (received ${tweetLength(text)})` }, 400);
      const item = await env.DB.prepare("SELECT telegram_message_id, platform, source_url FROM queue WHERE id = ? AND status = 'pending_approval'").bind(id).first<{ telegram_message_id: number | null; platform: string; source_url: string }>();
      const result = await env.DB.prepare("UPDATE queue SET text = ?, thread_parts = NULL WHERE id = ? AND status = 'pending_approval'").bind(text, id).run();
      if (result.meta.changes && item?.telegram_message_id) await telegram(env, 'editMessageText', { chat_id: Number(env.TELEGRAM_OWNER_ID), message_id: item.telegram_message_id, text: `✏️ Updated draft #${id} · ${item.platform}\n${item.source_url}\n\n${text}`, reply_markup: { inline_keyboard: [[{ text: 'Approve', callback_data: `a:${id}` }, { text: 'Reject', callback_data: `r:${id}` }]] }, disable_web_page_preview: true }).catch(() => undefined);
      return result.meta.changes ? json({ ok: true, message: `Updated #${id}.` }) : json({ ok: false, error: 'Draft unavailable' }, 409);
    }
    return json({ ok: false, error: 'Unknown action' }, 400);
  }
  return json({ ok: false, error: 'Not found' }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') return json({ ok: true, service: 'x-auto-api' });
    if (url.pathname.startsWith('/telegram/webhook/')) {
      if (!secureEqual(url.pathname.split('/').pop() ?? '', env.TELEGRAM_WEBHOOK_SECRET)) return json({ ok: false }, 403);
      return telegramWebhook(request, env);
    }
    if (url.pathname.startsWith('/api/')) return api(request, env, url);
    return json({ ok: false, error: 'Not found' }, 404);
  },
  async scheduled(_event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil((async () => {
      const now = nowIso(); const cutoff = sevenDaysAgo();
      const unsent = await env.DB.prepare("SELECT * FROM queue WHERE status = 'pending_approval' AND telegram_message_id IS NULL AND expires_at > ? ORDER BY id LIMIT 20").bind(now).all<QueueDbRow>();
      for (const row of unsent.results) {
        try {
          await notifyDraft(env, {
            platform: row.platform, sourceId: row.source_id, sourceUrl: row.source_url,
            sourceHandle: row.source_handle, text: row.text,
            threadParts: row.thread_parts ? JSON.parse(row.thread_parts) : undefined,
            links: row.links ? JSON.parse(row.links) : undefined, score: row.score,
          }, row.id, row.expires_at);
        } catch { /* retry on the next hourly invocation */ }
      }
      const expired = await env.DB.prepare('SELECT telegram_message_id FROM queue WHERE expires_at <= ?').bind(now).all<{ telegram_message_id: number | null }>();
      for (const item of expired.results) {
        if (item.telegram_message_id) await telegram(env, 'deleteMessage', { chat_id: Number(env.TELEGRAM_OWNER_ID), message_id: item.telegram_message_id }).catch(() => undefined);
      }
      await env.DB.batch([
        env.DB.prepare("DELETE FROM queue WHERE status IN ('rejected', 'expired', 'posted', 'published')"),
        env.DB.prepare('DELETE FROM queue WHERE expires_at <= ? OR created_at <= ?').bind(now, cutoff),
        env.DB.prepare('DELETE FROM seen WHERE seen_at <= ?').bind(cutoff),
        env.DB.prepare("DELETE FROM run_log WHERE started_at <= ?").bind(cutoff),
      ]);
    })());
  },
};
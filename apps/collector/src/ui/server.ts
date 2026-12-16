import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { loadConfig, tweetLength, type Config, type RawPost } from '@x-auto/shared';
import { draftKeyboard, renderDraft } from '../bot/render.js';
import { addSource, addSubreddit, editConfigFile, removeSource, removeSubreddit, setValue, updateSource, type SourceKind } from '../config-edit.js';
import type { LlmClient } from '../llm/client.js';
import type { Resolver } from '../pipeline/links.js';
import type { QueueItem, QueueStore } from '../queue/store.js';
import type { TelegramApi } from '../telegram/api.js';
import { addTweetByUrl } from './addTweet.js';
import { esc, loginPage, page, safeHref } from './html.js';
import { addExample, exampleText, replaceLinkExamples } from './styleEdit.js';

export interface UiDeps {
  queue: QueueStore;
  configPath: string;
  stylePath: string;
  token: string;
  now: () => Date;
  llm: LlmClient | null;
  fetchTweet: (url: string) => Promise<RawPost>;
  resolver: Resolver;
  runCollect: () => Promise<{ ok: boolean; output: string }>;
  api?: TelegramApi | undefined;
  ownerId?: number | undefined;
  sleep?: (ms: number) => Promise<void>;
}

export interface UiRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string | undefined>;
  form: URLSearchParams;
}
export interface UiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const COOKIE = 'xauto_session';
const RUN_COOLDOWN_MS = 15 * 60_000;
const HOST_OK = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

const sessionValue = (token: string) => createHash('sha256').update(`x-auto-ui:${token}`).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const html = (body: string, status = 200): UiResponse => ({ status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }, body });
const redirect = (to: string, o: { msg?: string; err?: string } = {}, extra: Record<string, string> = {}): UiResponse => {
  const q = new URLSearchParams();
  if (o.msg) q.set('msg', o.msg.slice(0, 300));
  if (o.err) q.set('err', o.err.slice(0, 300));
  const qs = q.toString();
  return { status: 303, headers: { Location: qs ? `${to}?${qs}` : to, ...extra }, body: '' };
};

const csv = (s: string | null): string[] => (s ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
function num(form: URLSearchParams, key: string, label: string): number {
  const n = Number(form.get(key));
  if (form.get(key) === null || form.get(key) === '' || Number.isNaN(n)) throw new Error(`${label} must be a number`);
  return n;
}
const handleOf = (url: string) => url.replace(/\/+$/, '').split('/').pop() ?? url;

export function createUi(d: UiDeps) {
  let running = false;
  const expected = sessionValue(d.token);

  async function syncTelegram(item: QueueItem | null, note: string, keyboard: boolean): Promise<void> {
    if (!item?.telegramMessageId || !d.api || !d.ownerId) return;
    try {
      await d.api.editMessage(d.ownerId, item.telegramMessageId, renderDraft(item, note), keyboard ? draftKeyboard(item.id) : undefined);
    } catch {
      /* best effort: the dashboard is the source of truth */
    }
  }

  const cfgOrNull = (): Config | null => {
    try {
      return loadConfig(d.configPath);
    } catch {
      return null;
    }
  };

  async function handle(req: UiRequest): Promise<UiResponse> {
    const host = req.headers.host ?? '';
    if (!HOST_OK.test(host)) return html('Forbidden', 403);
    const post = req.method === 'POST';
    if (post) {
      const origin = req.headers.origin;
      if (origin) {
        let ok = false;
        try {
          ok = new URL(origin).host === host;
        } catch {
          /* invalid origin */
        }
        if (!ok) return html('Forbidden', 403);
      }
    }

    if (req.path === '/login') {
      if (!post) return html(loginPage());
      const given = sessionValue(req.form.get('token') ?? '');
      if (!same(given, expected)) return html(loginPage('Wrong token.'), 401);
      return redirect('/queue', {}, { 'Set-Cookie': `${COOKIE}=${expected}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` });
    }
    if (req.path === '/logout' && post) return redirect('/login', {}, { 'Set-Cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });

    const cookie = /(?:^|;\s*)xauto_session=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
    if (!same(cookie, expected)) return post ? html('Sign in first', 401) : redirect('/login');

    const flash = { msg: req.query.get('msg'), err: req.query.get('err') };
    const now = d.now();
    const f = req.form;

    if (req.path === '/' && !post) return redirect('/queue');

    // ---------------- Queue ----------------
    if (req.path === '/queue' && !post) {
      const card = (i: QueueItem, actions: boolean) => `<div class="card"><div class="meta">#${i.id} · score ${i.score.toFixed(2)} · @${esc(i.sourceHandle)} · <a href="${safeHref(i.sourceUrl)}" target="_blank" rel="noreferrer noopener">source</a> · expires ${esc(i.expiresAt.slice(0, 16).replace('T', ' '))} UTC · <span class="pill">${esc(i.status)}</span></div>${
        actions && i.status === 'pending_approval'
          ? `<form method="post" action="/queue/${i.id}/edit"><textarea name="text" maxlength="1500">${esc(i.text)}</textarea><div class="meta">${tweetLength(i.text)}/280 (links count 23)</div><div class="row"><button>Save edit</button></div></form><div class="row"><form method="post" action="/queue/${i.id}/approve"><button class="ok">Approve</button></form><form method="post" action="/queue/${i.id}/reject"><button class="bad">Reject</button></form></div>`
          : `<div class="draft">${esc(i.text)}</div>${actions ? `<div class="row"><form method="post" action="/queue/${i.id}/reject"><button class="bad">Cancel (don't post)</button></form></div>` : ''}${i.tweetId ? `<div class="meta"><a href="https://x.com/i/status/${esc(i.tweetId)}" target="_blank" rel="noreferrer noopener">view on X</a></div>` : ''}${i.error ? `<div class="meta">error: ${esc(i.error)}</div>` : ''}`
      }</div>`;
      const pending = d.queue.list(['pending_approval'], 50);
      const approved = d.queue.list(['approved'], 50);
      const recent = d.queue.list(['posted', 'rejected', 'expired', 'failed'], 15);
      const sect = (t: string, xs: QueueItem[], a: boolean, empty: string) => `<h2>${t} (${xs.length})</h2>${xs.length ? xs.map((x) => card(x, a)).join('') : `<div class="meta">${empty}</div>`}`;
      return html(page('Queue', '/queue', sect('Waiting for your approval', pending, true, 'Nothing waiting.') + sect('Approved, waiting to post', approved, true, 'Nothing approved yet.') + sect('Recent', recent, false, 'Nothing yet.'), flash));
    }
    const qa = /^\/queue\/(\d+)\/(approve|reject|edit)$/.exec(req.path);
    if (qa && post) {
      const id = Number(qa[1]);
      const item = d.queue.get(id);
      if (!item) return redirect('/queue', { err: `Draft #${id} not found` });
      if (qa[2] === 'approve') {
        if (!d.queue.approve(id, now)) return redirect('/queue', { err: `Cannot approve #${id}: it is ${item.status}` });
        await syncTelegram(d.queue.get(id), '✅ Approved in the dashboard. It will post in the next free slot.', false);
        return redirect('/queue', { msg: `Approved #${id}. It posts in the next free slot.` });
      }
      if (qa[2] === 'reject') {
        if (!d.queue.reject(id)) return redirect('/queue', { err: `Cannot reject #${id}: it is ${item.status}` });
        await syncTelegram(d.queue.get(id), '❌ Rejected in the dashboard.', false);
        return redirect('/queue', { msg: `Rejected #${id}.` });
      }
      const text = (f.get('text') ?? '').trim();
      if (!text) return redirect('/queue', { err: 'Text cannot be empty' });
      if (tweetLength(text) > 280) return redirect('/queue', { err: `Too long: ${tweetLength(text)}/280. Not saved.` });
      if (!d.queue.updateText(id, text)) return redirect('/queue', { err: `Cannot edit #${id}: it is ${item.status}` });
      await syncTelegram(d.queue.get(id), '✏️ Edited in the dashboard. Approve when it looks right.', true);
      return redirect('/queue', { msg: `Saved #${id}. It still needs your approval.` });
    }

    // ---------------- Add a tweet ----------------
    if (req.path === '/add' && !post) {
      return html(page('Add a tweet', '/add', `<div class="card"><form method="post" action="/add"><label>Link to a tweet you like</label><input type="text" name="url" placeholder="https://x.com/user/status/123..." required>
<div class="row"><label class="inl"><input type="checkbox" name="watch"> Also watch this account (adds it to Sources)</label></div>
<div class="row"><button class="acc">Rewrite and add to the queue</button></div></form></div>
<div class="meta">It is fetched, rewritten in your voice with the same checks as scraped posts (no copying, numbers kept, links added by code), then waits in the queue for your approval. Takes about 10 to 30 seconds.</div>`, flash));
    }
    if (req.path === '/add' && post) {
      const cfg = cfgOrNull();
      if (!cfg) return redirect('/add', { err: 'config.yaml is invalid. Fix it in Settings or by hand.' });
      const r = await addTweetByUrl((f.get('url') ?? '').trim(), f.has('watch'), { queue: d.queue, cfg, configPath: d.configPath, stylePath: d.stylePath, llm: d.llm, fetchTweet: d.fetchTweet, resolver: d.resolver, api: d.api, ownerId: d.ownerId, now });
      return r.ok ? redirect('/queue', { msg: `Added as draft #${r.id}. Review and approve it below.${r.note ? ` (${r.note})` : ''}` }) : redirect('/add', { err: r.error });
    }

    // ---------------- Sources ----------------
    if (req.path === '/sources' && !post) {
      const cfg = cfgOrNull();
      if (!cfg) return html(page('Sources', '/sources', '<div class="msg err">config.yaml is invalid. Fix it by hand, then reload.</div>', flash));
      const rows = (kind: SourceKind, label: string) => {
        const list = cfg.sources[kind];
        return `<h2>${label} (${list.length})</h2>${list.map((e) => `<div class="card"><div class="meta"><b>@${esc(handleOf(e.url))}</b> <span class="pill ${e.enabled ? 'on' : 'off'}">${e.enabled ? 'enabled' : 'disabled'}</span></div>
<form method="post" action="/sources/update"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="url" value="${esc(e.url)}">
<label>Rewrite instructions for this source</label><input type="text" name="instructions" value="${esc(e.instructions ?? '')}" maxlength="400">
<div class="row"><label class="inl">Weight <input class="small" type="number" step="0.1" min="0.1" name="weight" value="${e.weight}"></label><label class="inl">Min likes <input class="small" type="number" min="0" name="min_likes" value="${e.min_likes ?? ''}" placeholder="default"></label><button>Save</button></div></form>
<div class="row"><form method="post" action="/sources/toggle"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="url" value="${esc(e.url)}"><button>${e.enabled ? 'Disable' : 'Enable'}</button></form><form method="post" action="/sources/remove"><input type="hidden" name="kind" value="${kind}"><input type="hidden" name="url" value="${esc(e.url)}"><button class="bad">Remove</button></form></div></div>`).join('') || '<div class="meta">None.</div>'}
<form method="post" action="/sources/add" class="card"><input type="hidden" name="kind" value="${kind}"><label>Add by URL or handle</label><div class="row"><input type="text" name="url" placeholder="${kind === 'x_profiles' ? 'https://x.com/handle or @handle' : 'https://reddit.com/user/name'}" style="flex:1" required><button class="acc">Add</button></div></form>`;
      };
      const flag = (name: string, label: string, on: boolean) => `<form method="post" action="/sources/flag" class="row"><input type="hidden" name="name" value="${name}"><input type="hidden" name="value" value="${on ? '0' : '1'}"><span class="pill ${on ? 'on' : 'off'}">${on ? 'on' : 'off'}</span> ${label} <button>${on ? 'Turn off' : 'Turn on'}</button></form>`;
      const subs = `<h2>Subreddits (${cfg.sources.subreddits.length})</h2><div class="card">${cfg.sources.subreddits.map((s) => `<form method="post" action="/sources/subreddit/remove" class="row"><input type="hidden" name="name" value="${esc(s)}">r/${esc(s)} <button class="bad">Remove</button></form>`).join('') || '<div class="meta">None.</div>'}<form method="post" action="/sources/subreddit/add" class="row"><input type="text" name="name" placeholder="subreddit" style="flex:1" required><button class="acc">Add</button></form></div>`;
      return html(page('Sources', '/sources', `<div class="meta">Changes apply from the next scraper run.</div>${rows('x_profiles', 'X profiles')}${rows('reddit_users', 'Reddit users')}${subs}<h2>Other sources</h2><div class="card">${flag('hackernews', 'Hacker News', cfg.sources.hackernews)}${flag('github_trending', 'GitHub trending', cfg.sources.github_trending)}</div>`, flash));
    }
    if (req.path.startsWith('/sources/') && post) {
      const kind = f.get('kind') === 'reddit_users' ? 'reddit_users' : 'x_profiles';
      const raw = (f.get('url') ?? '').trim();
      const toUrl = (s: string) => (/^https?:\/\//i.test(s) ? s : kind === 'x_profiles' ? `https://x.com/${s.replace(/^@/, '')}` : `https://reddit.com/user/${s.replace(/^\/?u\//, '')}`);
      try {
        let ok = true;
        let msg = 'Saved. Applies from the next scraper run.';
        if (req.path === '/sources/add') {
          if (!/^[A-Za-z0-9_]{1,20}$/.test(handleOf(toUrl(raw)))) throw new Error('That does not look like a valid handle or URL');
          editConfigFile(d.configPath, (doc) => (ok = addSource(doc, kind, toUrl(raw))));
          msg = ok ? `Added @${handleOf(toUrl(raw))}. Applies from the next scraper run.` : 'Already in the list.';
        } else if (req.path === '/sources/remove') editConfigFile(d.configPath, (doc) => (ok = removeSource(doc, kind, raw)));
        else if (req.path === '/sources/toggle') {
          const cur = cfgOrNull()?.sources[kind].find((e) => e.url === raw);
          editConfigFile(d.configPath, (doc) => (ok = updateSource(doc, kind, raw, { enabled: !(cur?.enabled ?? true) })));
        } else if (req.path === '/sources/update') {
          const w = Number(f.get('weight') ?? 1);
          const ml = f.get('min_likes');
          editConfigFile(d.configPath, (doc) => (ok = updateSource(doc, kind, raw, { instructions: (f.get('instructions') ?? '').trim(), weight: Number.isFinite(w) && w > 0 ? w : 1, min_likes: ml === null || ml === '' ? null : Number(ml) })));
        } else if (req.path === '/sources/flag') {
          const name = f.get('name');
          if (name !== 'hackernews' && name !== 'github_trending') throw new Error('Unknown source');
          editConfigFile(d.configPath, (doc) => setValue(doc, ['sources', name], f.get('value') === '1'));
        } else if (req.path === '/sources/subreddit/add') {
          const n = (f.get('name') ?? '').trim();
          if (!/^\/?(r\/)?[A-Za-z0-9_]{2,21}$/.test(n)) throw new Error('That does not look like a subreddit name');
          editConfigFile(d.configPath, (doc) => (ok = addSubreddit(doc, n)));
        } else if (req.path === '/sources/subreddit/remove') editConfigFile(d.configPath, (doc) => (ok = removeSubreddit(doc, f.get('name') ?? '')));
        else return html('Not found', 404);
        return ok ? redirect('/sources', { msg }) : redirect('/sources', { err: 'Nothing changed (not found or already there).' });
      } catch (err) {
        return redirect('/sources', { err: (err as Error).message });
      }
    }

    // ---------------- Settings ----------------
    if (req.path === '/settings' && !post) {
      const c = cfgOrNull();
      if (!c) return html(page('Settings', '/settings', '<div class="msg err">config.yaml is invalid. Fix it by hand, then reload.</div>', flash));
      const chk = (n: string, on: boolean, label: string) => `<label class="inl"><input type="checkbox" name="${n}"${on ? ' checked' : ''}> ${label}</label>`;
      const numIn = (n: string, v: number, label: string, step = '1') => `<div><label>${label}</label><input type="number" step="${step}" name="${n}" value="${v}"></div>`;
      return html(page('Settings', '/settings', `<form method="post" action="/settings">
<div class="card"><label>Audience (the LLM uses this to judge what is useful)</label><textarea name="audience" style="min-height:60px">${esc(c.audience ?? '')}</textarea></div>
<h2>Filters</h2><div class="card">${chk('require_link', c.filters.require_link, 'X posts must share an external link')}<div class="grid">${numIn('min_likes', c.filters.min_likes, 'Min likes (X)')}${numIn('max_age_hours', c.filters.max_age_hours, 'Max age (hours)')}${numIn('min_relevance', c.filters.min_relevance, 'Min usefulness score (1-10)')}${numIn('keep_top_per_run', c.filters.keep_top_per_run, 'Candidates per run')}${numIn('max_links', c.filters.max_links, 'Max links per tweet')}</div>
<label>Keywords to require (comma separated, empty = any)</label><input type="text" name="keywords_include" value="${esc(c.filters.keywords_include.join(', '))}">
<label>Keywords to skip</label><input type="text" name="keywords_exclude" value="${esc(c.filters.keywords_exclude.join(', '))}">
<label>Blocked link domains</label><input type="text" name="blocked_link_domains" value="${esc(c.filters.blocked_link_domains.join(', '))}"></div>
<h2>Posting</h2><div class="card"><div class="grid">${numIn('drip_every_hours', c.schedule.drip_every_hours, 'Hours between posts')}${numIn('max_per_day', c.posting.max_per_day, 'Max posts per day')}<div><label>Window start (HH:MM, ${esc(c.schedule.timezone)})</label><input type="text" name="window_start" value="${esc(c.schedule.drip_window[0])}"></div><div><label>Window end</label><input type="text" name="window_end" value="${esc(c.schedule.drip_window[1])}"></div></div>${chk('posting_enabled', c.posting.enabled, 'Posting enabled')}<div class="meta">Owner approval is always required and cannot be turned off here.</div></div>
<div class="row"><button class="acc">Save settings</button></div></form>`, flash));
    }
    if (req.path === '/settings' && post) {
      try {
        editConfigFile(d.configPath, (doc) => {
          const aud = (f.get('audience') ?? '').trim();
          if (aud) setValue(doc, ['audience'], aud);
          else doc.deleteIn(['audience']);
          setValue(doc, ['filters', 'require_link'], f.has('require_link'));
          setValue(doc, ['filters', 'min_likes'], num(f, 'min_likes', 'Min likes'));
          setValue(doc, ['filters', 'max_age_hours'], num(f, 'max_age_hours', 'Max age'));
          setValue(doc, ['filters', 'min_relevance'], num(f, 'min_relevance', 'Min usefulness score'));
          setValue(doc, ['filters', 'keep_top_per_run'], num(f, 'keep_top_per_run', 'Candidates per run'));
          setValue(doc, ['filters', 'max_links'], num(f, 'max_links', 'Max links'));
          setValue(doc, ['filters', 'keywords_include'], csv(f.get('keywords_include')));
          setValue(doc, ['filters', 'keywords_exclude'], csv(f.get('keywords_exclude')));
          setValue(doc, ['filters', 'blocked_link_domains'], csv(f.get('blocked_link_domains')));
          setValue(doc, ['schedule', 'drip_every_hours'], num(f, 'drip_every_hours', 'Hours between posts'));
          setValue(doc, ['schedule', 'drip_window'], [(f.get('window_start') ?? '').trim(), (f.get('window_end') ?? '').trim()]);
          setValue(doc, ['posting', 'max_per_day'], num(f, 'max_per_day', 'Max posts per day'));
          setValue(doc, ['posting', 'enabled'], f.has('posting_enabled'));
          // posting.require_approval is deliberately never written from the UI
        });
        return redirect('/settings', { msg: 'Saved. The bot picks up posting changes within a minute; the scraper on its next run.' });
      } catch (err) {
        return redirect('/settings', { err: `Not saved: ${(err as Error).message}` });
      }
    }

    // ---------------- Style ----------------
    if (req.path === '/style' && !post) {
      const md = readFileSync(d.stylePath, 'utf8');
      return html(page('Style', '/style', `<div class="card"><form method="post" action="/style"><label>style.md (used in every rewrite prompt)</label><textarea name="content" style="min-height:380px" maxlength="20000">${esc(md)}</textarea><div class="row"><button class="acc">Save</button></div></form></div>
<div class="card"><form method="post" action="/style/add-example"><label>Add one of your tweets as an example (paste its link)</label><div class="row"><input type="text" name="url" placeholder="https://x.com/you/status/..." style="flex:1" required><button>Fetch and add</button></div></form>
<form method="post" action="/style/fetch-examples" class="row"><button>Replace link-only examples with their tweet text</button></form></div>`, flash));
    }
    if (req.path === '/style' && post) {
      const content = f.get('content') ?? '';
      if (content.length > 20_000 || !content.trim()) return redirect('/style', { err: 'Style file must be between 1 and 20000 characters' });
      writeFileSync(d.stylePath, content.replace(/\r\n/g, '\n'));
      return redirect('/style', { msg: 'Saved.' });
    }
    if (req.path === '/style/add-example' && post) {
      try {
        const text = await exampleText((f.get('url') ?? '').trim(), d.fetchTweet, d.resolver);
        writeFileSync(d.stylePath, addExample(readFileSync(d.stylePath, 'utf8'), text));
        return redirect('/style', { msg: 'Example added.' });
      } catch (err) {
        return redirect('/style', { err: (err as Error).message });
      }
    }
    if (req.path === '/style/fetch-examples' && post) {
      const r = await replaceLinkExamples(readFileSync(d.stylePath, 'utf8'), (u) => exampleText(u, d.fetchTweet, d.resolver), d.sleep);
      if (r.replaced) writeFileSync(d.stylePath, r.md);
      return redirect('/style', r.failed.length ? { msg: `Replaced ${r.replaced}.`, err: `Could not read: ${r.failed.join(' | ')}` } : { msg: r.replaced ? `Replaced ${r.replaced} example(s) with tweet text.` : 'No link-only examples found.' });
    }

    // ---------------- Controls ----------------
    if (req.path === '/controls' && !post) {
      const paused = d.queue.getKv('paused') === '1';
      const c = d.queue.counts();
      const backoff = d.queue.getKv('x_backoff_until');
      const lastRun = d.queue.getKv('last_run');
      const lr = lastRun ? (JSON.parse(lastRun) as { at: string; ok: boolean; output: string }) : null;
      const bo = backoff && new Date(backoff) > now ? `X rate limit backoff until ${backoff.slice(11, 16)} UTC` : 'none';
      return html(page('Controls', '/controls', `<div class="card"><div class="meta">Posting: <span class="pill ${paused ? 'off' : 'on'}">${paused ? 'PAUSED' : 'active'}</span> · X backoff: ${esc(bo)} · last post: ${esc(d.queue.lastPostedAt() ?? 'never')}</div>
<div class="row">${['pending_approval', 'approved', 'posted', 'rejected', 'expired', 'failed'].map((s) => `<span class="pill">${s}: ${c[s] ?? 0}</span>`).join('')}</div>
<div class="row"><form method="post" action="/controls/${paused ? 'resume' : 'pause'}"><button class="${paused ? 'ok' : 'bad'}">${paused ? 'Resume posting' : 'Pause all posting'}</button></form></div></div>
<h2>Scraper</h2><div class="card"><div class="meta">Runs the collector now: scrape, rewrite, send drafts to the queue and Telegram. Posts nothing. Limited to once every 15 minutes so X is not hammered.${running ? ' <b>Running now...</b>' : ''}</div>
<div class="row"><form method="post" action="/controls/run"><button class="acc"${running ? ' disabled' : ''}>Run scraper now</button></form></div>
${lr ? `<div class="meta">Last run ${esc(lr.at.slice(0, 16).replace('T', ' '))} UTC: ${lr.ok ? 'finished' : 'failed'}</div><pre>${esc(lr.output)}</pre>` : ''}</div>`, flash));
    }
    if (req.path === '/controls/pause' && post) {
      d.queue.setKv('paused', '1');
      return redirect('/controls', { msg: 'Posting paused.' });
    }
    if (req.path === '/controls/resume' && post) {
      d.queue.deleteKv('paused');
      return redirect('/controls', { msg: 'Posting resumed.' });
    }
    if (req.path === '/controls/run' && post) {
      if (running) return redirect('/controls', { err: 'A run is already in progress.' });
      const last = d.queue.getKv('last_run_at');
      if (last && now.getTime() - new Date(last).getTime() < RUN_COOLDOWN_MS) return redirect('/controls', { err: 'Last run was less than 15 minutes ago. Wait a bit so X is not rate-limited.' });
      running = true;
      d.queue.setKv('last_run_at', now.toISOString());
      void d
        .runCollect()
        .then((r) => d.queue.setKv('last_run', JSON.stringify({ at: d.now().toISOString(), ok: r.ok, output: r.output.slice(-2500) })))
        .catch((e: Error) => d.queue.setKv('last_run', JSON.stringify({ at: d.now().toISOString(), ok: false, output: e.message })))
        .finally(() => {
          running = false;
        });
      return redirect('/controls', { msg: 'Scraper started. Reload in a minute to see the result.' });
    }

    return html(page('Not found', '', '<div class="meta">No such page.</div>'), 404);
  }

  return { handle };
}

/** HTTP wrapper. Listens on 127.0.0.1 only. */
export function listenUi(ui: ReturnType<typeof createUi>, port: number): Server {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > 100_000) req.destroy();
      else chunks.push(c);
    });
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : v;
      ui.handle({ method: req.method ?? 'GET', path: url.pathname, query: url.searchParams, headers, form: new URLSearchParams(Buffer.concat(chunks).toString('utf8')) })
        .then((r) => {
          res.writeHead(r.status, r.headers);
          res.end(r.body);
        })
        .catch((err: Error) => {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end(`Error: ${err.message}`);
        });
    });
  });
  server.listen(port, '127.0.0.1');
  return server;
}

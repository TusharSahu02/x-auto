import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, type RawPost } from '@x-auto/shared';
import { fetchTweetByUrl, parseTweetUrl } from '../src/sources/tweetByUrl.js';
import { QueueStore } from '../src/queue/store.js';
import { createUi, type UiDeps, type UiRequest } from '../src/ui/server.js';
import { addExample, replaceLinkExamples } from '../src/ui/styleEdit.js';
import { addSource, editConfigFile, removeSource, updateSource } from '../src/config-edit.js';
import { draft, fakeTelegram } from './helpers.js';

const TOKEN = 'correct-horse-battery';
const now = new Date('2026-12-16T06:30:00Z');

const CONFIG = `# my config
niche: "tech"
audience: "devs"
sources:
  x_profiles:
    - https://x.com/alpha # keep me
    - url: https://x.com/beta
      instructions: "short"
filters:
  require_link: true
`;
const STYLE = '# Style\n\n## Voice\n- Tone: direct\n\n## Example posts\n1. https://x.com/me/status/11111?s=20\n2. already text\n\n## Per-source tweaks\n- x\n';

function setup(over: Partial<UiDeps> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'xauto-'));
  const configPath = join(dir, 'config.yaml');
  const stylePath = join(dir, 'style.md');
  writeFileSync(configPath, CONFIG);
  writeFileSync(stylePath, STYLE);
  const queue = new QueueStore(':memory:');
  const tg = fakeTelegram();
  const tweet = (id: string): RawPost => ({ platform: 'x', sourceId: id, authorHandle: 'liked', url: `https://x.com/liked/status/${id}`, text: 'Vibecoders thank me later https://t.co/abc', createdAt: '2026-12-15T10:00:00.000Z', metrics: {}, media: [], isReply: false, isRepost: false });
  const ui = createUi({
    queue, configPath, stylePath, token: TOKEN, now: () => now,
    llm: { complete: async () => 'Free UI kit that makes AI-built apps look hand-made. Bookmark it.' },
    fetchTweet: async (u) => tweet(parseTweetUrl(u)?.id ?? '1'),
    resolver: async () => 'https://github.com/a/kit?utm_source=x',
    runCollect: async () => ({ ok: true, output: 'done' }),
    sleep: async () => {},
    api: tg.api, ownerId: 4242,
    ...over,
  });
  const cookie = `xauto_session=${(ui as unknown as { _c?: string })._c ?? ''}`;
  return { ui, queue, configPath, stylePath, tg, cookie, dir };
}

const req = (method: string, path: string, o: { form?: Record<string, string>; cookie?: string; host?: string; origin?: string; query?: string } = {}): UiRequest => ({
  method, path, query: new URLSearchParams(o.query ?? ''),
  headers: { host: o.host ?? 'localhost:3000', ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.origin ? { origin: o.origin } : {}) },
  form: new URLSearchParams(o.form ?? {}),
});

/** Flash message (msg or err) carried in a redirect, decoded. */
const flash = (r: { headers: Record<string, string> }): string => {
  const q = new URLSearchParams((r.headers.Location ?? '').split('?')[1] ?? '');
  return q.get('err') ?? q.get('msg') ?? '';
};

async function login(ui: ReturnType<typeof createUi>): Promise<string> {
  const r = await ui.handle(req('POST', '/login', { form: { token: TOKEN } }));
  expect(r.status).toBe(303);
  return /xauto_session=[a-f0-9]+/.exec(r.headers['Set-Cookie'] ?? '')?.[0] ?? '';
}

describe('auth and request safety', () => {
  it('requires login for every page and POST', async () => {
    const { ui, queue } = setup();
    const id = queue.enqueue(draft('1'), '2026-12-17T00:00:00Z', now) as number;
    expect((await ui.handle(req('GET', '/queue'))).headers.Location ?? '').toBe('/login');
    expect((await ui.handle(req('POST', `/queue/${id}/approve`))).status).toBe(401);
    expect(queue.get(id)?.status).toBe('pending_approval');
  });

  it('rejects a wrong token and accepts the right one', async () => {
    const { ui } = setup();
    expect((await ui.handle(req('POST', '/login', { form: { token: 'nope' } }))).status).toBe(401);
    expect((await login(ui)).length).toBeGreaterThan(20);
  });

  it('blocks foreign Host headers (DNS rebinding) and cross-origin POSTs', async () => {
    const { ui } = setup();
    const c = await login(ui);
    expect((await ui.handle(req('GET', '/queue', { cookie: c, host: 'evil.example.com' }))).status).toBe(403);
    expect((await ui.handle(req('POST', '/controls/pause', { cookie: c, origin: 'https://evil.example.com' }))).status).toBe(403);
    expect((await ui.handle(req('POST', '/controls/pause', { cookie: c, origin: 'http://localhost:3000' }))).status).toBe(303);
  });

  it('escapes tweet text (no stored XSS)', async () => {
    const { ui, queue } = setup();
    const c = await login(ui);
    queue.enqueue(draft('1', { text: '<script>alert(1)</script> "x"' }), '2026-12-17T00:00:00Z', now);
    const body = (await ui.handle(req('GET', '/queue', { cookie: c }))).body;
    expect(body).not.toContain('<script>alert(1)</script>');
    expect(body).toContain('&lt;script&gt;');
  });
});

describe('queue actions', () => {
  it('approve, edit rules and reject match the Telegram rules', async () => {
    const { ui, queue, tg } = setup();
    const c = await login(ui);
    const id = queue.enqueue(draft('1'), '2026-12-17T00:00:00Z', now) as number;
    queue.setTelegramMessage(id, 100);

    expect(flash(await ui.handle(req('POST', `/queue/${id}/edit`, { cookie: c, form: { text: 'x'.repeat(300) } })))).toContain('Too long');
    expect(flash(await ui.handle(req('POST', `/queue/${id}/edit`, { cookie: c, form: { text: 'Better hook' } })))).not.toBe('');
    expect(queue.get(id)?.text).toBe('Better hook');
    expect(queue.get(id)?.status).toBe('pending_approval');

    await ui.handle(req('POST', `/queue/${id}/approve`, { cookie: c }));
    expect(queue.get(id)?.status).toBe('approved');
    expect(tg.edits.at(-1)?.text).toContain('Approved in the dashboard');

    await ui.handle(req('POST', `/queue/${id}/edit`, { cookie: c, form: { text: 'sneaky' } }));
    expect(queue.get(id)?.text).toBe('Better hook'); // no edits after approval
  });

  it('reject stops an approved item from posting', async () => {
    const { ui, queue } = setup();
    const c = await login(ui);
    const id = queue.enqueue(draft('1'), '2026-12-17T00:00:00Z', now) as number;
    queue.approve(id, now);
    await ui.handle(req('POST', `/queue/${id}/reject`, { cookie: c }));
    expect(queue.nextApproved(now)).toBeNull();
  });
});

describe('add a tweet', () => {
  it('rewrites, adds links in code, queues as pending_approval and sends to Telegram', async () => {
    const { ui, queue, tg } = setup();
    const c = await login(ui);
    const r = await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://x.com/liked/status/777777' } }));
    expect(r.headers.Location ?? '').toContain('/queue');
    const item = queue.get(1);
    expect(item?.status).toBe('pending_approval');
    expect(item?.text).toContain('https://github.com/a/kit');
    expect(item?.text).toContain('via @liked');
    expect(tg.sent).toHaveLength(1);
  });

  it('adds the author to sources when asked, keeping comments', async () => {
    const { ui, configPath } = setup();
    const c = await login(ui);
    await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://x.com/liked/status/777777', watch: 'on' } }));
    const text = readFileSync(configPath, 'utf8');
    expect(text).toContain('# my config');
    expect(text).toContain('https://x.com/liked');
  });

  it('refuses bad links, missing LLM and a link that is already queued', async () => {
    const { ui } = setup();
    const c = await login(ui);
    expect(flash(await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://example.com/x' } })))).not.toBe('');
    const noLlm = setup({ llm: null });
    const c2 = await login(noLlm.ui);
    expect(flash((await noLlm.ui.handle(req('POST', '/add', { cookie: c2, form: { url: 'https://x.com/a/status/12345' } }))))).toContain('LLM_API_KEY');
    await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://x.com/liked/status/777777' } }));
    const again = await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://x.com/liked/status/888888' } }));
    expect(flash(again)).toContain('already in the queue');
  });

  it('does not queue a rewrite that fails the checks (copied text)', async () => {
    const { ui, queue } = setup({ llm: { complete: async () => 'Vibecoders thank me later github.com/a/kit' } });
    const c = await login(ui);
    const r = await ui.handle(req('POST', '/add', { cookie: c, form: { url: 'https://x.com/liked/status/777777' } }));
    expect(flash(r)).toContain('did not pass the checks');
    expect(queue.get(1)).toBeNull();
  });
});

describe('sources and settings', () => {
  it('add, disable, update and remove a source; comments survive; disabled sources are skipped', async () => {
    const { ui, configPath } = setup();
    const c = await login(ui);
    await ui.handle(req('POST', '/sources/add', { cookie: c, form: { kind: 'x_profiles', url: '@gamma' } }));
    await ui.handle(req('POST', '/sources/toggle', { cookie: c, form: { kind: 'x_profiles', url: 'https://x.com/alpha' } }));
    await ui.handle(req('POST', '/sources/update', { cookie: c, form: { kind: 'x_profiles', url: 'https://x.com/beta', instructions: 'punchy', weight: '2', min_likes: '30' } }));
    let cfg = loadConfig(configPath);
    expect(cfg.sources.x_profiles.map((e) => [e.url.split('/').pop(), e.enabled])).toEqual([['alpha', false], ['beta', true], ['gamma', true]]);
    expect(cfg.sources.x_profiles[1]).toMatchObject({ instructions: 'punchy', weight: 2, min_likes: 30 });
    expect(readFileSync(configPath, 'utf8')).toContain('# my config');
    await ui.handle(req('POST', '/sources/remove', { cookie: c, form: { kind: 'x_profiles', url: 'https://x.com/gamma' } }));
    cfg = loadConfig(configPath);
    expect(cfg.sources.x_profiles).toHaveLength(2);
  });

  it('rejects junk handles and never breaks the config file', async () => {
    const { ui, configPath } = setup();
    const c = await login(ui);
    const before = readFileSync(configPath, 'utf8');
    const r = await ui.handle(req('POST', '/sources/add', { cookie: c, form: { kind: 'x_profiles', url: 'bad handle; rm -rf' } }));
    expect(flash(r)).not.toBe('');
    expect(readFileSync(configPath, 'utf8')).toBe(before);
  });

  it('saves valid settings, rejects invalid ones without writing, and cannot touch require_approval', async () => {
    const { ui, configPath } = setup();
    const c = await login(ui);
    const good = { audience: 'builders', min_likes: '80', max_age_hours: '48', min_relevance: '7', keep_top_per_run: '10', max_links: '3', keywords_include: 'AI, Node', keywords_exclude: 'giveaway', blocked_link_domains: '', drip_every_hours: '4', max_per_day: '8', window_start: '10:00', window_end: '20:00', require_link: 'on', posting_enabled: 'on' };
    await ui.handle(req('POST', '/settings', { cookie: c, form: { ...good, 'posting.require_approval': 'false', require_approval: 'false' } }));
    const cfg = loadConfig(configPath);
    expect(cfg.filters.min_likes).toBe(80);
    expect(cfg.filters.keywords_include).toEqual(['AI', 'Node']);
    expect(cfg.schedule.drip_window).toEqual(['10:00', '20:00']);
    expect(cfg.posting.require_approval).toBe(true);

    const before = readFileSync(configPath, 'utf8');
    const bad = await ui.handle(req('POST', '/settings', { cookie: c, form: { ...good, window_start: '9pm' } }));
    expect(flash(bad)).not.toBe('');
    expect(readFileSync(configPath, 'utf8')).toBe(before);
  });
});

describe('style and controls', () => {
  it('replaces link-only examples with the tweet text', async () => {
    const { ui, stylePath } = setup();
    const c = await login(ui);
    await ui.handle(req('POST', '/style/fetch-examples', { cookie: c }));
    const md = readFileSync(stylePath, 'utf8');
    expect(md).not.toContain('https://x.com/me/status');
    expect(md).toContain('1. Vibecoders thank me later');
    expect(md).toContain('2. already text');
  });

  it('addExample appends inside the Example posts section', () => {
    const out = addExample(STYLE, 'New one');
    expect(out.indexOf('3. New one')).toBeGreaterThan(out.indexOf('2. already text'));
    expect(out.indexOf('3. New one')).toBeLessThan(out.indexOf('## Per-source tweaks'));
  });

  it('keeps failed examples as they were', async () => {
    const r = await replaceLinkExamples(STYLE, async () => { throw new Error('nope'); }, async () => {});
    expect(r.replaced).toBe(0);
    expect(r.md).toBe(STYLE);
    expect(r.failed).toHaveLength(1);
  });

  it('pause/resume work, and run-now has a cooldown and no double start', async () => {
    let runs = 0;
    const { ui, queue } = setup({ runCollect: async () => { runs++; return { ok: true, output: 'ok' }; } });
    const c = await login(ui);
    await ui.handle(req('POST', '/controls/pause', { cookie: c }));
    expect(queue.getKv('paused')).toBe('1');
    await ui.handle(req('POST', '/controls/resume', { cookie: c }));
    expect(queue.getKv('paused')).toBeNull();
    await ui.handle(req('POST', '/controls/run', { cookie: c }));
    const second = await ui.handle(req('POST', '/controls/run', { cookie: c }));
    expect(flash(second)).toMatch(/already in progress|15 minutes/);
    await new Promise((r) => setTimeout(r, 10));
    expect(runs).toBe(1);
    expect(JSON.parse(queue.getKv('last_run') ?? '{}').ok).toBe(true);
  });
});

describe('config editor + tweet reader', () => {
  it('addSource/removeSource/updateSource are idempotent and validated', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xauto-'));
    const p = join(dir, 'c.yaml');
    writeFileSync(p, CONFIG);
    let added = true;
    editConfigFile(p, (d) => (added = addSource(d, 'x_profiles', 'https://x.com/alpha')));
    expect(added).toBe(false);
    let gone = true;
    editConfigFile(p, (d) => (gone = removeSource(d, 'x_profiles', 'https://x.com/nobody')));
    expect(gone).toBe(false);
    editConfigFile(p, (d) => void updateSource(d, 'x_profiles', 'https://x.com/alpha', { enabled: false }));
    expect(loadConfig(p).sources.x_profiles[0]?.enabled).toBe(false);
    expect(() => editConfigFile(p, (d) => void d.setIn(['filters', 'max_links'], 99))).toThrow();
  });

  it('parses a tweet link and reads real `agent-reach read` output', async () => {
    expect(parseTweetUrl('https://x.com/arpit_bhayani/status/2130556625866121525?a=1&s=20')).toEqual({ handle: 'arpit_bhayani', id: '2130556625866121525' });
    expect(parseTweetUrl('https://example.com/a/status/1')).toBeNull();
    const fixture = readFileSync(resolve(__dirname, 'fixtures/x-read.json'), 'utf8');
    const post = await fetchTweetByUrl('https://x.com/arpit_bhayani/status/2130556625866121525', { run: async () => fixture });
    expect(post).toMatchObject({ authorHandle: 'arpit_bhayani', sourceId: '2130556625866121525', text: 'curious engineers, thank me later. https://t.co/Ww5LX99au2' });
    expect(post.createdAt).toBe('2026-12-09T06:54:18.000Z');
  });

  it('reads the "## Name on X" heading variant (real output)', async () => {
    const fixture = readFileSync(resolve(__dirname, 'fixtures/x-read-h2.json'), 'utf8');
    const post = await fetchTweetByUrl('https://x.com/neropursue/status/2132360130750722370', { run: async () => fixture });
    expect(post.text).toBe('Vibecoders thank me later https://t.co/0K11z0TQpI');
    expect(post.authorHandle).toBe('neropursue');
  });

  it('reports unreadable tweets clearly', async () => {
    await expect(fetchTweetByUrl('https://x.com/a/status/12345', { run: async () => JSON.stringify({ ok: true, items: [{ text: 'Log in to X' }] }) })).rejects.toThrow(/tweet text/);
  });
});

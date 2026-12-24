import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig, tweetLength, type Config } from '@x-auto/shared';
import {
  addSource,
  addSubreddit,
  editConfigFile,
  removeSource,
  removeSubreddit,
  setValue,
  updateSource,
  type SourceKind,
  type SourcePatch,
} from '../../collector/src/config-edit.js';
import { draftKeyboard, renderDraft } from '../../collector/src/bot/render.js';
import { llmFromEnv, type LlmClient } from '../../collector/src/llm/client.js';
import { defaultResolver } from '../../collector/src/pipeline/links.js';
import type { QueueItem, QueueStore } from '../../collector/src/queue/store.js';
import { fetchTweetByUrl } from '../../collector/src/sources/tweetByUrl.js';
import { HttpTelegramApi, type TelegramApi } from '../../collector/src/telegram/api.js';
import { addTweetByUrl } from '../../collector/src/ui/addTweet.js';
import { addExample, exampleText, replaceLinkExamples } from '../../collector/src/ui/styleEdit.js';
import { QueueStore as QueueStoreCtor } from '../../collector/src/queue/store.js';
import { env, loadRootEnv, projectRoot } from './root';
import type { DashboardState, LastRun } from './types';

const RUN_COOLDOWN_MS = 15 * 60_000;

interface Globals {
  __xautoDash?: {
    queue?: QueueStore;
    running?: boolean;
  };
}
const g = globalThis as unknown as Globals;
const globals = (): NonNullable<Globals['__xautoDash']> => (g.__xautoDash ??= {});

export function queueStore(): QueueStore {
  const box = globals();
  box.queue ??= new QueueStoreCtor(resolve(projectRoot(), 'queue.db'));
  return box.queue;
}

function cfgPaths() {
  const root = projectRoot();
  return {
    root,
    configPath: resolve(root, 'config.yaml'),
    stylePath: resolve(root, 'style.md'),
  };
}

function telegram(): { api: TelegramApi; ownerId: number } | null {
  const token = env('TELEGRAM_BOT_TOKEN');
  const ownerId = Number(env('TELEGRAM_OWNER_ID'));
  if (!token || !Number.isInteger(ownerId) || ownerId <= 0) return null;
  return { api: new HttpTelegramApi(token), ownerId };
}

function llmOrNull(): LlmClient | null {
  loadRootEnv();
  return llmFromEnv(process.env);
}

function loadCfg(): Config {
  return loadConfig(cfgPaths().configPath);
}

function readStyle(path: string): string {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
}

export function getState(): DashboardState {
  const box = globals();
  const { root, configPath, stylePath } = cfgPaths();
  const q = queueStore();
  let config: Config | null = null;
  let configError: string | null = null;
  try {
    config = loadConfig(configPath);
  } catch (err) {
    configError = (err as Error).message;
  }
  const backoff = q.getKv('x_backoff_until');
  let lastRun: LastRun | null = null;
  const rawLastRun = q.getKv('last_run');
  if (rawLastRun) {
    try {
      lastRun = JSON.parse(rawLastRun) as LastRun;
    } catch {
      lastRun = null;
    }
  }
  const toView = (i: QueueItem) => ({ ...i });
  return {
    now: new Date().toISOString(),
    root,
    configPath,
    configError,
    config,
    style: readStyle(stylePath),
    queue: {
      pending: q.list(['pending_approval'], 100).map(toView),
      approved: q.list(['approved'], 100).map(toView),
      recent: q.list(['posted', 'rejected', 'expired', 'failed'], 30).map(toView),
    },
    counts: q.counts(),
    paused: q.getKv('paused') === '1',
    backoffUntil: backoff,
    lastPostedAt: q.lastPostedAt(),
    lastRun,
    running: box.running === true,
    health: {
      llm: llmOrNull() !== null,
      telegram: telegram() !== null,
      xAuth: !!env('X_CLIENT_ID') && existsSync(resolve(root, env('X_TOKEN_FILE') ?? '.x-tokens.json')),
      reddit: !!env('REDDIT_CLIENT_ID') && !!env('REDDIT_CLIENT_SECRET'),
    },
  };
}

async function syncTelegram(item: QueueItem | null, note: string, keyboard: boolean): Promise<void> {
  const tg = telegram();
  if (!tg || !item?.telegramMessageId) return;
  try {
    await tg.api.editMessage(tg.ownerId, item.telegramMessageId, renderDraft(item, note), keyboard ? draftKeyboard(item.id) : undefined);
  } catch {
    /* best effort: the dashboard is the source of truth */
  }
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asBool = (v: unknown): boolean => v === true || v === 'true' || v === 'on' || v === '1';

function asNumber(v: unknown, label: string): number {
  if (v === '' || v === null || v === undefined) throw new Error(`${label} must be a number`);
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${label} must be a number`);
  return n;
}

const asCsv = (v: unknown): string[] =>
  asString(v)
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

const handleOf = (url: string): string => url.replace(/\/+$/, '').split('/').pop() ?? url;

function kindOf(v: unknown): SourceKind {
  if (v === 'x_profiles' || v === 'reddit_users') return v;
  throw new Error('Unknown source kind');
}

/** Execute one dashboard action. Throws a readable error; callers wrap it into { ok: false, error }. */
export async function runAction(action: string, p: Record<string, unknown>): Promise<string | undefined> {
  const q = queueStore();
  const { configPath, stylePath } = cfgPaths();
  const now = new Date();

  switch (action) {
    // ---------------- Queue ----------------
    case 'queue.approve': {
      const id = asNumber(p.id, 'id');
      const item = q.get(id);
      if (!item) throw new Error(`Draft #${id} not found`);
      if (!q.approve(id, now)) throw new Error(`Cannot approve #${id}: it is ${item.status}`);
      await syncTelegram(q.get(id), '✅ Approved in the dashboard. It will post in the next free slot.', false);
      return `Approved #${id}. It posts in the next free slot.`;
    }
    case 'queue.reject': {
      const id = asNumber(p.id, 'id');
      const item = q.get(id);
      if (!item) throw new Error(`Draft #${id} not found`);
      if (!q.reject(id)) throw new Error(`Cannot reject #${id}: it is ${item.status}`);
      await syncTelegram(q.get(id), '❌ Rejected in the dashboard.', false);
      return `Rejected #${id}.`;
    }
    case 'queue.edit': {
      const id = asNumber(p.id, 'id');
      const item = q.get(id);
      if (!item) throw new Error(`Draft #${id} not found`);
      const text = asString(p.text).trim();
      if (!text) throw new Error('Text cannot be empty');
      const len = tweetLength(text);
      if (len > 280) throw new Error(`Too long: ${len}/280. Not saved.`);
      if (!q.updateText(id, text)) throw new Error(`Cannot edit #${id}: it is ${item.status}`);
      await syncTelegram(q.get(id), '✏️ Edited in the dashboard. Approve when it looks right.', true);
      return `Saved #${id}. It still needs your approval.`;
    }

    // ---------------- Add a tweet ----------------
    case 'addTweet': {
      const url = asString(p.url).trim();
      if (!url) throw new Error('Paste a tweet link first');
      const cfg = loadCfg();
      const tg = telegram();
      const r = await addTweetByUrl(url, asBool(p.watch), {
        queue: q,
        cfg,
        configPath,
        stylePath,
        llm: llmOrNull(),
        fetchTweet: (u) => fetchTweetByUrl(u),
        resolver: defaultResolver,
        api: tg?.api,
        ownerId: tg?.ownerId,
        now,
      });
      if (!r.ok) throw new Error(r.error);
      return `Added as draft #${r.id}. Review and approve it in the Queue.${r.note ? ` (${r.note})` : ''}`;
    }

    // ---------------- Sources ----------------
    case 'source.add': {
      const kind = kindOf(p.kind);
      const raw = asString(p.url).trim();
      if (!raw) throw new Error('Enter a URL or handle');
      const url = /^https?:\/\//i.test(raw)
        ? raw
        : kind === 'x_profiles'
          ? `https://x.com/${raw.replace(/^@/, '')}`
          : `https://reddit.com/user/${raw.replace(/^\/?u\//, '')}`;
      if (!/^[A-Za-z0-9_]{1,20}$/.test(handleOf(url))) throw new Error('That does not look like a valid handle or URL');
      let added = false;
      editConfigFile(configPath, (doc) => {
        added = addSource(doc, kind, url);
      });
      if (!added) throw new Error('Already in the list');
      return `Added @${handleOf(url)}. Applies from the next scraper run.`;
    }
    case 'source.remove': {
      const kind = kindOf(p.kind);
      let ok = false;
      editConfigFile(configPath, (doc) => {
        ok = removeSource(doc, kind, asString(p.url));
      });
      if (!ok) throw new Error('Not found');
      return 'Removed. Applies from the next scraper run.';
    }
    case 'source.toggle': {
      const kind = kindOf(p.kind);
      const url = asString(p.url);
      const cur = loadCfg().sources[kind].find((e) => e.url === url);
      if (!cur) throw new Error('Source not found');
      let ok = false;
      editConfigFile(configPath, (doc) => {
        ok = updateSource(doc, kind, url, { enabled: !cur.enabled });
      });
      if (!ok) throw new Error('Could not update source');
      return `${cur.enabled ? 'Disabled' : 'Enabled'} @${handleOf(url)}.`;
    }
    case 'source.update': {
      const kind = kindOf(p.kind);
      const url = asString(p.url);
      const weight = Number(p.weight);
      const ml = p.min_likes;
      const patch: SourcePatch = {
        instructions: asString(p.instructions).trim(),
        weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
        min_likes: ml === null || ml === undefined || ml === '' ? null : asNumber(ml, 'Min likes'),
      };
      let ok = false;
      editConfigFile(configPath, (doc) => {
        ok = updateSource(doc, kind, url, patch);
      });
      if (!ok) throw new Error('Source not found');
      return `Saved @${handleOf(url)}.`;
    }
    case 'source.flag': {
      const name = asString(p.name);
      if (name !== 'hackernews' && name !== 'github_trending') throw new Error('Unknown source');
      editConfigFile(configPath, (doc) => setValue(doc, ['sources', name], asBool(p.value)));
      return `${name} is now ${asBool(p.value) ? 'on' : 'off'}.`;
    }
    case 'subreddit.add': {
      const name = asString(p.name).trim();
      if (!/^\/?(r\/)?[A-Za-z0-9_]{2,21}$/.test(name)) throw new Error('That does not look like a subreddit name');
      let ok = false;
      editConfigFile(configPath, (doc) => {
        ok = addSubreddit(doc, name);
      });
      if (!ok) throw new Error('Already in the list');
      return `Added r/${name.replace(/^\/?r\//, '')}.`;
    }
    case 'subreddit.remove': {
      let ok = false;
      editConfigFile(configPath, (doc) => {
        ok = removeSubreddit(doc, asString(p.name));
      });
      if (!ok) throw new Error('Not found');
      return 'Subreddit removed.';
    }

    // ---------------- Settings ----------------
    case 'settings.save': {
      editConfigFile(configPath, (doc) => {
        const niche = asString(p.niche).trim();
        if (niche) setValue(doc, ['niche'], niche);
        const aud = asString(p.audience).trim();
        if (aud) setValue(doc, ['audience'], aud);
        else doc.deleteIn(['audience']);

        setValue(doc, ['filters', 'require_link'], asBool(p.require_link));
        setValue(doc, ['filters', 'skip_replies'], asBool(p.skip_replies));
        setValue(doc, ['filters', 'skip_reposts'], asBool(p.skip_reposts));
        setValue(doc, ['filters', 'min_likes'], asNumber(p.min_likes, 'Min likes'));
        setValue(doc, ['filters', 'min_reddit_score'], asNumber(p.min_reddit_score, 'Min Reddit score'));
        setValue(doc, ['filters', 'max_age_hours'], asNumber(p.max_age_hours, 'Max age'));
        setValue(doc, ['filters', 'min_relevance'], asNumber(p.min_relevance, 'Min usefulness score'));
        setValue(doc, ['filters', 'keep_top_per_run'], asNumber(p.keep_top_per_run, 'Candidates per run'));
        setValue(doc, ['filters', 'max_links'], asNumber(p.max_links, 'Max links'));
        setValue(doc, ['filters', 'keywords_include'], asCsv(p.keywords_include));
        setValue(doc, ['filters', 'keywords_exclude'], asCsv(p.keywords_exclude));
        setValue(doc, ['filters', 'blocked_link_domains'], asCsv(p.blocked_link_domains));

        setValue(doc, ['schedule', 'drip_every_hours'], asNumber(p.drip_every_hours, 'Hours between posts'));
        setValue(doc, ['schedule', 'drip_window'], [asString(p.window_start).trim(), asString(p.window_end).trim()]);
        setValue(doc, ['posting', 'max_per_day'], asNumber(p.max_per_day, 'Max posts per day'));
        setValue(doc, ['posting', 'max_per_month'], asNumber(p.max_per_month, 'Max posts per month'));
        setValue(doc, ['posting', 'enabled'], asBool(p.posting_enabled));
        // posting.require_approval is deliberately never written from the UI
      });
      return 'Saved. The bot picks up posting changes within a minute; the scraper on its next run.';
    }

    // ---------------- Style ----------------
    case 'style.save': {
      const content = asString(p.content);
      if (content.length > 20_000 || !content.trim()) throw new Error('Style file must be between 1 and 20000 characters');
      writeFileSync(stylePath, content.replace(/\r\n/g, '\n'));
      return 'Style saved.';
    }
    case 'style.addExample': {
      const url = asString(p.url).trim();
      if (!url) throw new Error('Paste a tweet link first');
      const text = await exampleText(url, (u) => fetchTweetByUrl(u), defaultResolver);
      writeFileSync(stylePath, addExample(readStyle(stylePath), text));
      return 'Example added.';
    }
    case 'style.fetchExamples': {
      const r = await replaceLinkExamples(
        readStyle(stylePath),
        (u) => exampleText(u, (x) => fetchTweetByUrl(x), defaultResolver),
        (ms) => new Promise((res) => setTimeout(res, Math.min(ms, 1000))),
      );
      if (r.replaced) writeFileSync(stylePath, r.md);
      if (r.failed.length) throw new Error(`Replaced ${r.replaced}. Could not read: ${r.failed.join(' | ')}`);
      return r.replaced ? `Replaced ${r.replaced} example(s) with tweet text.` : 'No link-only examples found.';
    }

    // ---------------- Controls ----------------
    case 'control.pause': {
      q.setKv('paused', '1');
      return 'Posting paused.';
    }
    case 'control.resume': {
      q.deleteKv('paused');
      return 'Posting resumed.';
    }
    case 'control.run': {
      const box = globals();
      if (box.running) throw new Error('A run is already in progress.');
      const last = q.getKv('last_run_at');
      if (last && now.getTime() - new Date(last).getTime() < RUN_COOLDOWN_MS) {
        throw new Error('Last run was less than 15 minutes ago. Wait a bit so X is not rate-limited.');
      }
      box.running = true;
      q.setKv('last_run_at', now.toISOString());
      const { root } = cfgPaths();
      execFile('npm', ['run', '-s', 'collect', '--', '--live'], { cwd: root, timeout: 600_000, maxBuffer: 5_000_000 }, (err, stdout, stderr) => {
        const output = `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;]*m/g, '').trim(); // eslint-disable-line no-control-regex
        q.setKv('last_run', JSON.stringify({ at: new Date().toISOString(), ok: !err, output: output.slice(-4000) } satisfies LastRun));
        box.running = false;
      });
      return 'Scraper started. Refresh in a minute to see the result.';
    }
    default:
      throw new Error(`Unknown action: ${action}`);
  }
}

export function configForTests(): Config {
  return loadCfg();
}

export function staticallyKnownPaths(): { root: string; configPath: string; stylePath: string; queuePath: string } {
  const p = cfgPaths();
  return { ...p, queuePath: resolve(p.root, 'queue.db') };
}

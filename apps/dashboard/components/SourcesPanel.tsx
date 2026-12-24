'use client';

import { useEffect, useState } from 'react';
import type { DashboardState } from '../lib/types';
import type { SourceEntry } from '@x-auto/shared';
import { Icon } from './Icons';
import { Act, Card, Pill, SectionHeader, Toggle, btn, btnDanger, btnPrimary, inputCls } from './ui';

function handleOf(url: string): string {
  return url.replace(/\/+$/, '').split('/').pop() ?? url;
}

function SourceCard({ entry, kind, act, busy }: { entry: SourceEntry; kind: 'x_profiles' | 'reddit_users'; act: Act; busy: boolean }) {
  const [instructions, setInstructions] = useState(entry.instructions ?? '');
  const [weight, setWeight] = useState(String(entry.weight));
  const [minLikes, setMinLikes] = useState(entry.min_likes === undefined ? '' : String(entry.min_likes));
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (dirty) return;
    setInstructions(entry.instructions ?? '');
    setWeight(String(entry.weight));
    setMinLikes(entry.min_likes === undefined ? '' : String(entry.min_likes));
  }, [entry.instructions, entry.weight, entry.min_likes, dirty]);

  return (
    <Card className={`p-4 ${entry.enabled ? '' : 'opacity-60'}`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-semibold text-white">@{handleOf(entry.url)}</span>
        <Pill color={entry.enabled ? 'emerald' : 'slate'}>{entry.enabled ? 'enabled' : 'disabled'}</Pill>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('source.toggle', { kind, url: entry.url })}
            className={btn}
          >
            {entry.enabled ? 'Disable' : 'Enable'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Remove @${handleOf(entry.url)} from sources?`)) void act('source.remove', { kind, url: entry.url });
            }}
            className={btnDanger}
          >
            Remove
          </button>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Rewrite instructions</label>
          <input
            type="text"
            value={instructions}
            maxLength={400}
            placeholder="e.g. Resource share: one short hook line on what it is and who it helps."
            onChange={(e) => {
              setInstructions(e.target.value);
              setDirty(true);
            }}
            className={inputCls}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Weight</label>
          <input
            type="number"
            step="0.1"
            min="0.1"
            value={weight}
            onChange={(e) => {
              setWeight(e.target.value);
              setDirty(true);
            }}
            className={inputCls}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Min likes override</label>
          <input
            type="number"
            min="0"
            value={minLikes}
            placeholder="default"
            onChange={(e) => {
              setMinLikes(e.target.value);
              setDirty(true);
            }}
            className={inputCls}
          />
        </div>
      </div>
      <div className="mt-3 flex justify-end">
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={async () => {
            const ok = await act('source.update', { kind, url: entry.url, instructions, weight, min_likes: minLikes === '' ? null : minLikes });
            if (ok) setDirty(false);
          }}
          className={btn}
        >
          Save
        </button>
      </div>
    </Card>
  );
}

function SourceList({
  kind,
  label,
  desc,
  entries,
  placeholder,
  act,
  busy,
}: {
  kind: 'x_profiles' | 'reddit_users';
  label: string;
  desc: string;
  entries: SourceEntry[];
  placeholder: string;
  act: Act;
  busy: boolean;
}) {
  const [value, setValue] = useState('');
  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!value.trim()) return;
    const ok = await act('source.add', { kind, url: value.trim() });
    if (ok) setValue('');
  }
  return (
    <section>
      <SectionHeader title={`${label} (${entries.length})`} desc={desc} />
      <div className="space-y-3">
        {entries.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : entries.map((e) => <SourceCard key={e.url} entry={e} kind={kind} act={act} busy={busy} />)}
      </div>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <input type="text" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} className={inputCls} />
        <button type="submit" disabled={busy || !value.trim()} className={`${btnPrimary} shrink-0`}>
          <Icon name="plus" className="h-4 w-4" /> Add
        </button>
      </form>
    </section>
  );
}

export default function SourcesPanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const [sub, setSub] = useState('');
  const cfg = state.config;
  if (!cfg) return <Card>Fix config.yaml first.</Card>;

  async function addSub(e: React.FormEvent) {
    e.preventDefault();
    if (!sub.trim()) return;
    const ok = await act('subreddit.add', { name: sub.trim() });
    if (ok) setSub('');
  }

  return (
    <div className="space-y-10">
      <div className="rounded-2xl border border-sky-400/20 bg-sky-400/5 px-4 py-3 text-sm text-sky-200/90">
        Changes apply from the next scraper run. X posts are scraped as original posts only — replies and reposts are skipped.
        {state.health.reddit ? null : <span className="mt-1 block text-slate-400">Reddit needs REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET in .env; until then it is skipped.</span>}
      </div>

      <SourceList
        kind="x_profiles"
        label="X profiles"
        desc="Watch-list read via Agent Reach (throwaway account, best-effort). Add handles or full profile URLs."
        entries={cfg.sources.x_profiles}
        placeholder="https://x.com/handle or @handle"
        act={act}
        busy={busy}
      />

      <SourceList
        kind="reddit_users"
        label="Reddit users"
        desc="Users whose submissions are checked via the official Reddit API."
        entries={cfg.sources.reddit_users}
        placeholder="https://reddit.com/user/name or u/name"
        act={act}
        busy={busy}
      />

      <section>
        <SectionHeader title={`Subreddits (${cfg.sources.subreddits.length})`} desc="Top / hot posts from these subreddits via the official Reddit API." />
        <Card>
          <div className="flex flex-wrap gap-2">
            {cfg.sources.subreddits.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : null}
            {cfg.sources.subreddits.map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-slate-950/60 py-1 pl-3 pr-1.5 text-sm text-slate-200">
                r/{s}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act('subreddit.remove', { name: s })}
                  className="rounded-full px-1.5 text-slate-500 transition hover:bg-rose-500/20 hover:text-rose-300"
                  aria-label={`Remove r/${s}`}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <form onSubmit={addSub} className="mt-4 flex gap-2">
            <input type="text" value={sub} onChange={(e) => setSub(e.target.value)} placeholder="subreddit (without r/)" className={inputCls} />
            <button type="submit" disabled={busy || !sub.trim()} className={`${btnPrimary} shrink-0`}>
              <Icon name="plus" className="h-4 w-4" /> Add
            </button>
          </form>
        </Card>
      </section>

      <section>
        <SectionHeader title="Other sources" desc="Free official APIs with no X rate-limit exposure." />
        <div className="grid gap-3 md:grid-cols-2">
          <Toggle
            checked={cfg.sources.hackernews}
            onChange={(v) => void act('source.flag', { name: 'hackernews', value: v })}
            label="Hacker News"
            desc="Top and best stories from the Firebase API."
            disabled={busy}
          />
          <Toggle
            checked={cfg.sources.github_trending}
            onChange={(v) => void act('source.flag', { name: 'github_trending', value: v })}
            label="GitHub trending"
            desc="Recently created repositories with fast-growing stars."
            disabled={busy}
          />
        </div>
      </section>
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import type { Config } from '@x-auto/shared';
import type { DashboardState } from '../lib/types';
import { Icon } from './Icons';
import { Act, Card, Label, SectionHeader, Toggle, btn, btnPrimary, inputCls } from './ui';

interface FormState {
  niche: string;
  audience: string;
  require_link: boolean;
  skip_replies: boolean;
  skip_reposts: boolean;
  min_likes: string;
  min_reddit_score: string;
  max_age_hours: string;
  min_relevance: string;
  keep_top_per_run: string;
  max_links: string;
  keywords_include: string;
  keywords_exclude: string;
  blocked_link_domains: string;
  drip_every_hours: string;
  window_start: string;
  window_end: string;
  max_per_day: string;
  max_per_month: string;
  posting_enabled: boolean;
}

function initForm(cfg: Config): FormState {
  return {
    niche: cfg.niche,
    audience: cfg.audience ?? '',
    require_link: cfg.filters.require_link,
    skip_replies: cfg.filters.skip_replies,
    skip_reposts: cfg.filters.skip_reposts,
    min_likes: String(cfg.filters.min_likes),
    min_reddit_score: String(cfg.filters.min_reddit_score),
    max_age_hours: String(cfg.filters.max_age_hours),
    min_relevance: String(cfg.filters.min_relevance),
    keep_top_per_run: String(cfg.filters.keep_top_per_run),
    max_links: String(cfg.filters.max_links),
    keywords_include: cfg.filters.keywords_include.join(', '),
    keywords_exclude: cfg.filters.keywords_exclude.join(', '),
    blocked_link_domains: cfg.filters.blocked_link_domains.join(', '),
    drip_every_hours: String(cfg.schedule.drip_every_hours),
    window_start: cfg.schedule.drip_window[0],
    window_end: cfg.schedule.drip_window[1],
    max_per_day: String(cfg.posting.max_per_day),
    max_per_month: String(cfg.posting.max_per_month),
    posting_enabled: cfg.posting.enabled,
  };
}

function NumField({ label, k, form, set, step = '1' }: { label: string; k: keyof FormState; form: FormState; set: (k: keyof FormState, v: string | boolean) => void; step?: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <input type="number" step={step} value={String(form[k])} onChange={(e) => set(k, e.target.value)} className={inputCls} />
    </div>
  );
}

export default function SettingsPanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const cfg = state.config;
  const [form, setForm] = useState<FormState | null>(() => (cfg ? initForm(cfg) : null));
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (cfg && !dirty) setForm(initForm(cfg));
  }, [cfg, dirty]);
  if (!cfg || !form) return <Card>Fix config.yaml first — settings cannot be edited while it is invalid.</Card>;

  function set<K extends keyof FormState>(k: K, v: FormState[K]) {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setDirty(true);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form) return;
    const ok = await act('settings.save', { ...form });
    if (ok) setDirty(false);
  }

  return (
    <form onSubmit={save} className="space-y-8">
      <section>
        <SectionHeader title="Niche & audience" desc="The LLM scores every candidate against this. Keep it specific: what you want to post about and who it is for." />
        <Card className="space-y-4">
          <div>
            <Label>Niche</Label>
            <input type="text" value={form.niche} onChange={(e) => set('niche', e.target.value)} required className={inputCls} />
          </div>
          <div>
            <Label hint="used by the usefulness check and rewrite prompt">Audience</Label>
            <textarea value={form.audience} onChange={(e) => set('audience', e.target.value)} rows={4} className={`${inputCls} resize-y leading-relaxed`} />
          </div>
          <div className="rounded-xl border border-white/5 bg-slate-950/40 px-3.5 py-2.5 text-xs text-slate-400">
            Text-only mode: images are off (<span className="font-mono text-slate-300">image.mode: none</span>). Media is never downloaded from source posts.
          </div>
        </Card>
      </section>

      <section>
        <SectionHeader title="Filters" desc="Applied before ranking. Original posts only is enforced by the reply/repost skips and the X search query." />
        <Card className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <Toggle checked={form.require_link} onChange={(v) => set('require_link', v)} label="Require external link" desc="X posts must share a resolved external link." />
            <Toggle checked={form.skip_replies} onChange={(v) => set('skip_replies', v)} label="Skip replies" desc="Only original posts." />
            <Toggle checked={form.skip_reposts} onChange={(v) => set('skip_reposts', v)} label="Skip reposts" desc="No retweets / boosts." />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <NumField label="Min likes (X)" k="min_likes" form={form} set={set} />
            <NumField label="Min Reddit score" k="min_reddit_score" form={form} set={set} />
            <NumField label="Max age (hours)" k="max_age_hours" form={form} set={set} />
            <NumField label="Min usefulness score (1–10)" k="min_relevance" form={form} set={set} />
            <NumField label="Candidates per run" k="keep_top_per_run" form={form} set={set} />
            <NumField label="Max links per tweet" k="max_links" form={form} set={set} />
          </div>
          <div>
            <Label hint="comma separated; empty = any">Keywords to require</Label>
            <input type="text" value={form.keywords_include} onChange={(e) => set('keywords_include', e.target.value)} className={inputCls} />
          </div>
          <div>
            <Label hint="comma separated">Keywords to skip</Label>
            <input type="text" value={form.keywords_exclude} onChange={(e) => set('keywords_exclude', e.target.value)} className={inputCls} />
          </div>
          <div>
            <Label hint="comma separated">Blocked link domains</Label>
            <input type="text" value={form.blocked_link_domains} onChange={(e) => set('blocked_link_domains', e.target.value)} className={inputCls} />
          </div>
        </Card>
      </section>

      <section>
        <SectionHeader title="Posting" desc={`Times use ${cfg.schedule.timezone}. Owner approval is always required and cannot be turned off.`} />
        <Card className="space-y-4">
          <Toggle checked={form.posting_enabled} onChange={(v) => set('posting_enabled', v)} label="Posting enabled" desc="Turn off to hold all posting (same as pause)." />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumField label="Hours between posts" k="drip_every_hours" form={form} set={set} />
            <div>
              <Label>Window start (HH:MM)</Label>
              <input type="text" value={form.window_start} onChange={(e) => set('window_start', e.target.value)} placeholder="09:00" className={inputCls} />
            </div>
            <div>
              <Label>Window end (HH:MM)</Label>
              <input type="text" value={form.window_end} onChange={(e) => set('window_end', e.target.value)} placeholder="21:00" className={inputCls} />
            </div>
            <NumField label="Max posts per day" k="max_per_day" form={form} set={set} />
            <NumField label="Max posts per month" k="max_per_month" form={form} set={set} />
          </div>
          <div className="flex items-center gap-2 rounded-xl border border-emerald-400/20 bg-emerald-400/5 px-3.5 py-2.5 text-xs text-emerald-300/90">
            <Icon name="check" className="h-4 w-4" /> posting.require_approval is locked to true — nothing posts without your approval.
          </div>
        </Card>
      </section>

      <div className="sticky bottom-4 z-10 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/90 px-4 py-3 shadow-2xl shadow-black/40 backdrop-blur">
        <p className="text-xs text-slate-500">Saved to config.yaml with comments preserved; validated before writing.</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || !dirty}
            onClick={() => {
              setForm(initForm(cfg));
              setDirty(false);
            }}
            className={btn}
          >
            Reset
          </button>
          <button type="submit" disabled={busy || !dirty} className={btnPrimary}>
            {busy ? 'Saving…' : 'Save settings'}
          </button>
        </div>
      </div>
    </form>
  );
}

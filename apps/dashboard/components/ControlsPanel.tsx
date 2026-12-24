'use client';

import type { DashboardState } from '../lib/types';
import { Icon } from './Icons';
import { Act, Card, Pill, SectionHeader, StatCard, btnOk, btnPrimary, btnDanger } from './ui';

function fmt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function ControlsPanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const backoffActive = !!state.backoffUntil && new Date(state.backoffUntil) > new Date();
  const counts = [
    ['pending_approval', 'pending', 'amber'],
    ['approved', 'approved', 'sky'],
    ['posted', 'posted', 'emerald'],
    ['rejected', 'rejected', 'rose'],
    ['expired', 'expired', 'slate'],
    ['failed', 'failed', 'rose'],
  ] as const;

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Posting"
          value={state.paused ? 'Paused' : 'Active'}
          accent={state.paused ? 'amber' : 'emerald'}
          hint={state.paused ? 'nothing will post' : 'drip poster running'}
        />
        <StatCard label="Last post" value={state.lastPostedAt ? fmt(state.lastPostedAt) : 'Never'} accent="sky" />
        <StatCard label="X backoff" value={backoffActive ? 'Rate limited' : 'None'} accent={backoffActive ? 'rose' : 'slate'} hint={state.backoffUntil ? `until ${fmt(state.backoffUntil)}` : undefined} />
        <StatCard label="Scraper" value={state.running ? 'Running…' : 'Idle'} accent={state.running ? 'sky' : 'slate'} hint={state.lastRun ? `last ${fmt(state.lastRun.at)}` : 'not run yet'} />
      </div>

      <section>
        <SectionHeader title="Posting control" desc="Pause stops the drip poster from posting anything. Approved drafts stay queued until they expire." />
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className={`inline-flex h-2.5 w-2.5 rounded-full ${state.paused ? 'bg-amber-400' : 'bg-emerald-400'}`} />
            <span className="text-sm text-slate-200">{state.paused ? 'Posting is paused' : 'Posting is active — one approved post per slot'}</span>
          </div>
          {state.paused ? (
            <button type="button" disabled={busy} onClick={() => void act('control.resume')} className={btnOk}>
              Resume posting
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void act('control.pause')} className={btnDanger}>
              Pause all posting
            </button>
          )}
        </Card>
      </section>

      <section>
        <SectionHeader title="Queue" desc="Live counts from queue.db." />
        <Card>
          <div className="flex flex-wrap gap-2">
            {counts.map(([key, label, color]) => (
              <Pill key={key} color={color}>
                {label}: {state.counts[key] ?? 0}
              </Pill>
            ))}
          </div>
        </Card>
      </section>

      <section>
        <SectionHeader
          title="Scraper"
          desc="Runs the collector now: fetch, dedupe, filter, rank, rewrite, queue and send drafts to Telegram. Posts nothing. Limited to once every 15 minutes so X is not hammered."
        />
        <Card>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" disabled={busy || state.running} onClick={() => void act('control.run')} className={btnPrimary}>
              <Icon name="controls" className="h-4 w-4" />
              {state.running ? 'Running…' : 'Run scraper now'}
            </button>
            {state.lastRun ? (
              <span className="text-xs text-slate-400">
                Last run {fmt(state.lastRun.at)} · {state.lastRun.ok ? <span className="text-emerald-300">finished</span> : <span className="text-rose-300">failed</span>}
              </span>
            ) : (
              <span className="text-xs text-slate-500">No runs recorded yet.</span>
            )}
          </div>
          {state.lastRun ? (
            <pre className="mono mt-4 max-h-80 overflow-auto whitespace-pre-wrap rounded-xl border border-white/5 bg-slate-950/70 p-3 text-xs leading-relaxed text-slate-300">
              {state.lastRun.output}
            </pre>
          ) : null}
        </Card>
      </section>

      <section>
        <SectionHeader title="Integrations" desc="Checked from .env and local token files. Restart the bot after changing credentials." />
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ['LLM rewrite', state.health.llm, 'LLM_API_KEY is set and the rewrite engine is ready.', 'Set LLM_API_KEY (and LLM_BASE_URL / LLM_MODEL) in .env.'],
              ['Telegram', state.health.telegram, 'Draft notifications and approval taps work.', 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_OWNER_ID in .env.'],
              ['X posting', state.health.xAuth, 'Tokens found — approved items post via the official X API.', 'Set X_CLIENT_ID / X_CLIENT_SECRET in .env, then run npm run x-auth.'],
              ['Reddit', state.health.reddit, 'Official Reddit API credentials are set.', 'Set REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET to enable Reddit sources.'],
            ] as const
          ).map(([name, ok, good, bad]) => (
            <div key={name} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-slate-900/60 p-4">
              <span className={`mt-1 inline-flex h-2 w-2 shrink-0 rounded-full ${ok ? 'bg-emerald-400' : 'bg-rose-400'}`} />
              <div>
                <div className="flex items-center gap-2">
                  <p className="text-sm font-semibold text-white">{name}</p>
                  <Pill color={ok ? 'emerald' : 'rose'}>{ok ? 'ready' : 'not configured'}</Pill>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-slate-400">{ok ? good : bad}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

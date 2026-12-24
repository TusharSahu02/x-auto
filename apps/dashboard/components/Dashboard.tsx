'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardState } from '../lib/types';
import AddPanel from './AddPanel';
import ControlsPanel from './ControlsPanel';
import { Icon } from './Icons';
import QueuePanel from './QueuePanel';
import SettingsPanel from './SettingsPanel';
import SourcesPanel from './SourcesPanel';
import StylePanel from './StylePanel';

type Tab = 'queue' | 'add' | 'sources' | 'settings' | 'style' | 'controls';

const NAV: { id: Tab; label: string; icon: 'queue' | 'plus' | 'sources' | 'settings' | 'style' | 'controls'; title: string; subtitle: string }[] = [
  { id: 'queue', label: 'Queue', icon: 'queue', title: 'Approval queue', subtitle: 'Review drafts, approve or reject. Only approved items are posted.' },
  { id: 'add', label: 'Add tweet', icon: 'plus', title: 'Add a tweet', subtitle: 'Paste a tweet you like — it is rewritten in your voice and queued for approval.' },
  { id: 'sources', label: 'Sources', icon: 'sources', title: 'Sources', subtitle: 'Watch-lists for X, Reddit, Hacker News and GitHub. Changes apply from the next run.' },
  { id: 'settings', label: 'Settings', icon: 'settings', title: 'Settings', subtitle: 'Niche, filters, posting window and caps. Owner approval can never be turned off.' },
  { id: 'style', label: 'Style', icon: 'style', title: 'Writing style', subtitle: 'style.md is sent with every rewrite prompt.' },
  { id: 'controls', label: 'Controls', icon: 'controls', title: 'Controls & status', subtitle: 'Pause posting, run the scraper, check integrations.' },
];

interface ToastState {
  kind: 'ok' | 'err';
  text: string;
}

function HealthDot({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-rose-400'}`} />
      {label}
    </span>
  );
}

export default function Dashboard() {
  const [state, setState] = useState<DashboardState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('queue');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  }, []);

  const refresh = useCallback(async (silent = false) => {
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.status === 401) {
        window.location.href = '/login';
        return;
      }
      const json = (await res.json()) as { ok?: boolean; state?: DashboardState; error?: string };
      if (!res.ok || !json.ok || !json.state) {
        if (!silent) setLoadError(json.error ?? 'Could not load dashboard state');
        return;
      }
      setLoadError(null);
      setState(json.state);
    } catch {
      if (!silent) setLoadError('Could not reach the dashboard server');
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh(true);
    }, 10_000);
    return () => {
      clearInterval(t);
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, [refresh]);

  const act = useCallback(
    async (action: string, payload: Record<string, unknown> = {}): Promise<boolean> => {
      setBusy(true);
      try {
        const res = await fetch('/api/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
        if (res.status === 401) {
          window.location.href = '/login';
          return false;
        }
        const json = (await res.json()) as { ok?: boolean; message?: string; error?: string; state?: DashboardState };
        if (json.state) setState(json.state);
        if (!res.ok || !json.ok) {
          showToast('err', json.error ?? 'Action failed');
          return false;
        }
        if (json.message) showToast('ok', json.message);
        else void refresh(true);
        return true;
      } catch {
        showToast('err', 'Could not reach the dashboard server');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [refresh, showToast],
  );

  async function logout() {
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    window.location.href = '/login';
  }

  const active = NAV.find((n) => n.id === tab) ?? (NAV[0] as (typeof NAV)[number]);

  if (!state) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        {loadError ? (
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200">
            <p className="font-semibold">Could not load the dashboard</p>
            <p className="mt-1 text-rose-300/80">{loadError}</p>
            <button type="button" onClick={() => void refresh()} className="mt-4 rounded-lg border border-rose-400/30 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/20">
              Retry
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-3 text-sm text-slate-400">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-sky-400" />
            Loading dashboard…
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-white/10 bg-slate-950/70 backdrop-blur-xl md:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-indigo-500 text-slate-950 shadow-lg shadow-sky-500/20">
            <Icon name="spark" className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold tracking-tight text-white">x-auto</p>
            <p className="text-[11px] text-slate-500">tech curation panel</p>
          </div>
        </div>

        <nav className="flex-1 space-y-1 px-3">
          {NAV.map((n) => {
            const on = tab === n.id;
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => setTab(n.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                  on ? 'bg-white/10 text-white shadow-inner' : 'text-slate-400 hover:bg-white/5 hover:text-slate-100'
                }`}
              >
                <Icon name={n.icon} className={`h-4 w-4 ${on ? 'text-sky-300' : ''}`} />
                {n.label}
                {n.id === 'queue' && state.queue.pending.length > 0 ? (
                  <span className="ml-auto rounded-full bg-amber-400/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300">{state.queue.pending.length}</span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-white/10 px-5 py-4">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <HealthDot ok={state.health.llm} label="LLM" />
            <HealthDot ok={state.health.telegram} label="Telegram" />
            <HealthDot ok={state.health.xAuth} label="X auth" />
            <HealthDot ok={state.health.reddit} label="Reddit" />
          </div>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className={state.paused ? 'font-medium text-amber-300' : 'text-emerald-300'}>{state.paused ? '● Posting paused' : '● Posting active'}</span>
            <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-300">approval required</span>
          </div>
          <button type="button" onClick={() => void logout()} className="flex items-center gap-2 text-xs text-slate-500 transition hover:text-slate-300">
            <Icon name="logout" className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </aside>

      <div className="border-b border-white/10 bg-slate-950/80 px-4 py-3 backdrop-blur md:hidden">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-indigo-500 text-slate-950">
              <Icon name="spark" className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold text-white">x-auto</span>
          </div>
          <button type="button" onClick={() => void logout()} className="text-xs text-slate-500">
            Sign out
          </button>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {NAV.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => setTab(n.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium ${tab === n.id ? 'bg-white/10 text-white' : 'text-slate-400'}`}
            >
              {n.label}
            </button>
          ))}
        </div>
      </div>

      <main className="md:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
          <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-white">{active.title}</h1>
              <p className="mt-1 text-sm text-slate-400">{active.subtitle}</p>
            </div>
            <div className="flex items-center gap-2">
              {state.running ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-1 text-xs text-sky-300">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" /> scraper running
                </span>
              ) : null}
            </div>
          </header>

          {state.configError ? (
            <div className="mb-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
              <p className="font-semibold">config.yaml is invalid — fix it in Settings or by hand, then reload.</p>
              <p className="mt-1 font-mono text-xs text-rose-300/80">{state.configError}</p>
            </div>
          ) : null}

          {tab === 'queue' ? <QueuePanel state={state} act={act} busy={busy} /> : null}
          {tab === 'add' ? <AddPanel state={state} act={act} busy={busy} /> : null}
          {tab === 'sources' ? <SourcesPanel state={state} act={act} busy={busy} /> : null}
          {tab === 'settings' ? <SettingsPanel state={state} act={act} busy={busy} /> : null}
          {tab === 'style' ? <StylePanel state={state} act={act} busy={busy} /> : null}
          {tab === 'controls' ? <ControlsPanel state={state} act={act} busy={busy} /> : null}
        </div>
      </main>

      {toast ? (
        <div className="pointer-events-none fixed bottom-5 right-5 z-50 max-w-sm">
          <div
            className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm shadow-2xl backdrop-blur ${
              toast.kind === 'ok' ? 'border-emerald-400/30 bg-emerald-950/80 text-emerald-200' : 'border-rose-400/30 bg-rose-950/80 text-rose-200'
            }`}
          >
            <Icon name={toast.kind === 'ok' ? 'check' : 'alert'} className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{toast.text}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

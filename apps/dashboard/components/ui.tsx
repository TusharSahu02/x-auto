'use client';

import type { ReactNode } from 'react';

export type Act = (action: string, payload?: Record<string, unknown>) => Promise<boolean>;

export const inputCls =
  'w-full rounded-xl border border-white/10 bg-slate-950/60 px-3 py-2 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-400/60 focus:ring-2 focus:ring-sky-400/15 disabled:opacity-50';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:border-white/20 hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50';

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-indigo-500 px-3.5 py-2 text-sm font-semibold text-white shadow-lg shadow-sky-500/15 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';

export const btnOk =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500/90 px-3.5 py-2 text-sm font-semibold text-emerald-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50';

export const btnDanger =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-sm font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50';

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-white/10 bg-slate-900/60 p-5 shadow-xl shadow-black/10 backdrop-blur-sm ${className}`}>{children}</div>;
}

export function SectionHeader({ title, desc, right }: { title: string; desc?: string; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-base font-semibold tracking-tight text-white">{title}</h2>
        {desc ? <p className="mt-1 max-w-3xl text-sm text-slate-400">{desc}</p> : null}
      </div>
      {right}
    </div>
  );
}

export function Label({ children, hint }: { children: ReactNode; hint?: string }) {
  return (
    <label className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
      {children}
      {hint ? <span className="ml-2 normal-case tracking-normal text-slate-500">{hint}</span> : null}
    </label>
  );
}

const TOGGLE_COLORS: Record<string, string> = {
  slate: 'border-white/10 bg-white/5 text-slate-300',
  emerald: 'border-emerald-400/30 bg-emerald-400/10 text-emerald-300',
  amber: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
  sky: 'border-sky-400/30 bg-sky-400/10 text-sky-300',
  rose: 'border-rose-400/30 bg-rose-400/10 text-rose-300',
  indigo: 'border-indigo-400/30 bg-indigo-400/10 text-indigo-300',
  violet: 'border-violet-400/30 bg-violet-400/10 text-violet-300',
};

export function Pill({ children, color = 'slate' }: { children: ReactNode; color?: keyof typeof TOGGLE_COLORS }) {
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${TOGGLE_COLORS[color] ?? TOGGLE_COLORS.slate}`}>{children}</span>;
}

const STATUS_COLOR: Record<string, keyof typeof TOGGLE_COLORS> = {
  pending_approval: 'amber',
  approved: 'sky',
  posted: 'emerald',
  rejected: 'rose',
  expired: 'slate',
  failed: 'rose',
};

export function StatusPill({ status }: { status: string }) {
  return <Pill color={STATUS_COLOR[status] ?? 'slate'}>{status.replace('_', ' ')}</Pill>;
}

export function Toggle({ checked, onChange, label, desc, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; desc?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-xl border border-white/10 bg-slate-950/40 px-3.5 py-3 text-left transition hover:border-white/20 disabled:opacity-50"
    >
      <span>
        <span className="block text-sm font-medium text-slate-100">{label}</span>
        {desc ? <span className="mt-0.5 block text-xs text-slate-400">{desc}</span> : null}
      </span>
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-sky-500' : 'bg-slate-700'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-5.5' : 'left-0.5'}`} style={{ left: checked ? 22 : 2 }} />
      </span>
    </button>
  );
}

export function StatCard({ label, value, hint, accent = 'sky' }: { label: string; value: string | number; hint?: string; accent?: string }) {
  const tone: Record<string, string> = {
    sky: 'from-sky-400/20 to-transparent text-sky-300',
    amber: 'from-amber-400/20 to-transparent text-amber-300',
    emerald: 'from-emerald-400/20 to-transparent text-emerald-300',
    rose: 'from-rose-400/20 to-transparent text-rose-300',
    slate: 'from-slate-400/10 to-transparent text-slate-300',
  };
  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-slate-900/60 p-4">
      <div className={`pointer-events-none absolute inset-0 bg-gradient-to-br ${tone[accent] ?? tone.sky}`} />
      <div className="relative">
        <p className="text-xs font-medium uppercase tracking-wider text-slate-400">{label}</p>
        <p className="mt-1 text-2xl font-semibold tracking-tight text-white">{value}</p>
        {hint ? <p className="mt-0.5 text-xs text-slate-400">{hint}</p> : null}
      </div>
    </div>
  );
}

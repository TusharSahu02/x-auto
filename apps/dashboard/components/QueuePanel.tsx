'use client';

import { useEffect, useState } from 'react';
import { tweetLength } from '../../../packages/shared/src/text';
import type { DashboardState, QueueItemView } from '../lib/types';
import { Icon } from './Icons';
import { Act, Card, Pill, SectionHeader, StatCard, StatusPill, btn, btnDanger, btnOk, inputCls } from './ui';

function fmt(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function SourceLink({ item }: { item: QueueItemView }) {
  const href = /^https?:\/\//i.test(item.sourceUrl) ? item.sourceUrl : '#';
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-slate-400 transition hover:text-sky-300">
      @{item.sourceHandle}
      <Icon name="external" className="h-3 w-3" />
    </a>
  );
}

function PendingCard({ item, act, busy }: { item: QueueItemView; act: Act; busy: boolean }) {
  const [text, setText] = useState(item.text);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setText(item.text);
  }, [item.text, dirty]);
  const len = tweetLength(text);
  const tooLong = len > 280;
  const changed = text.trim() !== item.text.trim();

  return (
    <Card className="border-amber-400/15">
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <span className="font-semibold text-white">#{item.id}</span>
        <Pill color={item.platform === 'x' ? 'sky' : item.platform === 'github' ? 'violet' : item.platform === 'reddit' ? 'amber' : 'emerald'}>{item.platform}</Pill>
        <SourceLink item={item} />
        <span>score {item.score.toFixed(2)}</span>
        <span>expires {fmt(item.expiresAt)}</span>
        <span className="ml-auto">
          <StatusPill status={item.status} />
        </span>
      </div>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setDirty(true);
        }}
        rows={4}
        maxLength={1500}
        className={`${inputCls} mono resize-y leading-relaxed`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className={`text-xs ${tooLong ? 'font-semibold text-rose-300' : 'text-slate-500'}`}>
          {len}/280
        </span>
        {item.links.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {item.links.map((l) => (
              <span key={l} className="max-w-[260px] truncate rounded-md border border-white/10 bg-slate-950/60 px-2 py-0.5 text-[11px] text-slate-400">
                {l.replace(/^https?:\/\//, '')}
              </span>
            ))}
          </div>
        ) : (
          <span className="text-[11px] text-slate-600">no external link</span>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || !dirty || !changed || tooLong}
            onClick={async () => {
              const ok = await act('queue.edit', { id: item.id, text });
              if (ok) setDirty(false);
            }}
            className={btn}
          >
            Save edit
          </button>
          <button type="button" disabled={busy} onClick={() => void act('queue.reject', { id: item.id })} className={btnDanger}>
            Reject
          </button>
          <button type="button" disabled={busy || tooLong} onClick={() => void act('queue.approve', { id: item.id })} className={btnOk}>
            <Icon name="check" className="h-4 w-4" /> Approve
          </button>
        </div>
      </div>
    </Card>
  );
}

function ApprovedCard({ item, act, busy }: { item: QueueItemView; act: Act; busy: boolean }) {
  return (
    <div className="rounded-xl border border-sky-400/15 bg-slate-900/50 p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
        <span className="font-semibold text-white">#{item.id}</span>
        <SourceLink item={item} />
        <span>approved {fmt(item.approvedAt)}</span>
        <span>expires {fmt(item.expiresAt)}</span>
        <span className="ml-auto">
          <StatusPill status={item.status} />
        </span>
      </div>
      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-200">{item.text}</p>
      <div className="mt-3 flex justify-end">
        <button type="button" disabled={busy} onClick={() => void act('queue.reject', { id: item.id })} className={btnDanger}>
          Cancel (don&apos;t post)
        </button>
      </div>
    </div>
  );
}

function RecentRow({ item }: { item: QueueItemView }) {
  return (
    <div className="flex items-start gap-3 border-b border-white/5 px-1 py-3 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span className="font-medium text-slate-300">#{item.id}</span>
          <StatusPill status={item.status} />
          <SourceLink item={item} />
          <span>{fmt(item.postedAt ?? item.approvedAt ?? item.createdAt)}</span>
          {item.tweetId ? (
            <a href={`https://x.com/i/status/${item.tweetId}`} target="_blank" rel="noreferrer noopener" className="text-sky-400 hover:text-sky-300">
              view on X ↗
            </a>
          ) : null}
        </div>
        <p className="line-clamp-2 whitespace-pre-wrap break-words text-sm text-slate-400">{item.text}</p>
        {item.error ? <p className="mt-1 text-xs text-rose-400">error: {item.error}</p> : null}
      </div>
    </div>
  );
}

export default function QueuePanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const { pending, approved, recent } = state.queue;
  const posted = state.counts.posted ?? 0;
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Waiting approval" value={pending.length} accent="amber" hint="needs your tap" />
        <StatCard label="Approved" value={approved.length} accent="sky" hint="queued to post" />
        <StatCard label="Posted" value={posted} accent="emerald" hint={state.lastPostedAt ? `last ${fmt(state.lastPostedAt)}` : 'nothing posted yet'} />
        <StatCard label="Rejected / expired" value={(state.counts.rejected ?? 0) + (state.counts.expired ?? 0)} accent="slate" hint="never posted" />
      </div>

      <section>
        <SectionHeader
          title={`Waiting for your approval (${pending.length})`}
          desc="Approve to let the bot post it in the next free slot, or edit the text first. Edited drafts still need approval. Posts also need your Telegram approval — this queue only holds approved items."
        />
        {pending.length === 0 ? (
          <Card className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <Icon name="check" className="h-6 w-6 text-emerald-400" />
            <p className="text-sm font-medium text-slate-200">Nothing waiting</p>
            <p className="text-xs text-slate-500">New drafts from the scraper or &quot;Add a tweet&quot; appear here and in Telegram.</p>
          </Card>
        ) : (
          <div className="space-y-3">
            {pending.map((item) => (
              <PendingCard key={item.id} item={item} act={act} busy={busy} />
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeader title={`Approved, waiting to post (${approved.length})`} desc="Posted one at a time, every few hours inside your posting window, max-per-day enforced." />
        {approved.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing approved yet.</p>
        ) : (
          <div className="space-y-3">
            {approved.map((item) => (
              <ApprovedCard key={item.id} item={item} act={act} busy={busy} />
            ))}
          </div>
        )}
      </section>

      <section>
        <SectionHeader title="Recent" desc="Posted, rejected, expired and failed drafts." />
        <Card className="p-2 sm:p-4">
          {recent.length === 0 ? <p className="p-3 text-sm text-slate-500">Nothing yet.</p> : recent.map((item) => <RecentRow key={item.id} item={item} />)}
        </Card>
      </section>
    </div>
  );
}

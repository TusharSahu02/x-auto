'use client';

import { useEffect, useState } from 'react';
import type { DashboardState } from '../lib/types';
import { Icon } from './Icons';
import { Act, Card, SectionHeader, btn, btnPrimary, inputCls } from './ui';

export default function StylePanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const [content, setContent] = useState(state.style);
  const [dirty, setDirty] = useState(false);
  const [exampleUrl, setExampleUrl] = useState('');

  useEffect(() => {
    if (!dirty) setContent(state.style);
  }, [state.style, dirty]);

  const linkOnly = content.split('\n').filter((l) => /^\s*(?:\d+[.)]|[-*])\s+https?:\/\/\S+\s*$/.test(l)).length;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const ok = await act('style.save', { content });
    if (ok) setDirty(false);
  }

  async function addExample(e: React.FormEvent) {
    e.preventDefault();
    if (!exampleUrl.trim()) return;
    const ok = await act('style.addExample', { url: exampleUrl.trim() });
    if (ok) {
      setExampleUrl('');
      setDirty(false);
    }
  }

  async function fetchExamples() {
    const ok = await act('style.fetchExamples');
    if (ok) setDirty(false);
  }

  return (
    <div className="space-y-6">
      <Card>
        <SectionHeader
          title="style.md"
          desc="Sent with every rewrite prompt. Replace template placeholders with your real voice and 3–5 example posts."
          right={
            dirty ? (
              <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs text-amber-300">Unsaved changes</span>
            ) : null
          }
        />
        <form onSubmit={save}>
          <textarea
            value={content}
            onChange={(e) => {
              setContent(e.target.value);
              setDirty(true);
            }}
            rows={22}
            maxLength={20_000}
            spellCheck={false}
            className={`${inputCls} mono resize-y text-[13px] leading-relaxed`}
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-500">{content.length.toLocaleString()} chars</p>
            <button type="submit" disabled={busy || !dirty} className={btnPrimary}>
              {busy ? 'Saving…' : 'Save style'}
            </button>
          </div>
        </form>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader title="Add an example" desc="Paste a link to one of your tweets — its text is fetched and appended to the Example posts section." />
          <form onSubmit={addExample} className="flex gap-2">
            <input
              type="url"
              value={exampleUrl}
              onChange={(e) => setExampleUrl(e.target.value)}
              placeholder="https://x.com/you/status/..."
              required
              className={inputCls}
            />
            <button type="submit" disabled={busy || !exampleUrl.trim()} className={`${btnPrimary} shrink-0`}>
              <Icon name="plus" className="h-4 w-4" /> Fetch &amp; add
            </button>
          </form>
        </Card>

        <Card>
          <SectionHeader
            title="Link-only examples"
            desc={
              linkOnly > 0
                ? `Found ${linkOnly} example(s) that are only links — the LLM cannot learn your voice from a URL.`
                : 'No link-only examples found. Examples contain readable text.'
            }
          />
          <button type="button" disabled={busy || linkOnly === 0} onClick={() => void fetchExamples()} className={btn}>
            Replace link-only examples with tweet text
          </button>
          {linkOnly > 0 ? (
            <p className="mt-2 text-xs text-slate-500">Some X pages sit behind a login wall — failed links are left untouched and reported.</p>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

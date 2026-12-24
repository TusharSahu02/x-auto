'use client';

import { useState } from 'react';
import type { DashboardState } from '../lib/types';
import { Icon } from './Icons';
import { Act, Card, Label, SectionHeader, Toggle, btnPrimary, inputCls } from './ui';

export default function AddPanel({ state, act, busy }: { state: DashboardState; act: Act; busy: boolean }) {
  const [url, setUrl] = useState('');
  const [watch, setWatch] = useState(true);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    const ok = await act('addTweet', { url: url.trim(), watch });
    if (ok) setUrl('');
  }

  return (
    <div className="space-y-6">
      {!state.health.llm ? (
        <div className="rounded-2xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm text-amber-200">
          LLM_API_KEY is not configured. Adding a tweet needs the LLM to rewrite it. Set it in .env and restart the bot.
        </div>
      ) : null}

      <Card>
        <SectionHeader title="Paste a tweet link" desc="It is fetched, links are resolved, rewritten in your voice with the same checks as scraped posts (no copying, facts kept, links added by code), then queued for approval. Takes about 10–30 seconds." />
        <form onSubmit={submit} className="space-y-4">
          <div>
            <Label>Link to a tweet you like</Label>
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://x.com/user/status/1234567890"
              required
              className={inputCls}
            />
          </div>
          <Toggle checked={watch} onChange={setWatch} label="Also watch this account" desc="Adds the author to your X Sources so future posts are scraped too." />
          <div className="flex items-center gap-3">
            <button type="submit" disabled={busy || !url.trim()} className={btnPrimary}>
              <Icon name="spark" className="h-4 w-4" />
              {busy ? 'Working…' : 'Rewrite and add to queue'}
            </button>
            <p className="text-xs text-slate-500">Nothing is posted until you approve it.</p>
          </div>
        </form>
      </Card>

      <Card className="border-white/5 bg-slate-900/30">
        <h3 className="mb-2 text-sm font-semibold text-slate-200">How it works</h3>
        <ul className="space-y-1.5 text-sm text-slate-400">
          <li>• The link is read and its destination URLs are resolved; tracking parameters are stripped.</li>
          <li>• The rewrite must pass similarity (&lt; 0.6) and fact checks against the source.</li>
          <li>• Attribution and links are appended by code, never typed by the LLM.</li>
          <li>• It lands in Queue as pending approval and is also sent to your Telegram bot.</li>
        </ul>
      </Card>
    </div>
  );
}

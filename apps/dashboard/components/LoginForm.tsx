'use client';

import { useState } from 'react';

export default function LoginForm() {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error ?? 'Sign in failed');
        return;
      }
      window.location.href = '/';
    } catch {
      setError('Could not reach the dashboard server');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-stone-50 px-4 text-zinc-950">
      <div className="w-full max-w-sm">
        <header className="mb-8">
          <h1 className="text-lg font-semibold tracking-tight text-zinc-950">x-auto</h1>
        </header>

        <form
          onSubmit={submit}
          className="rounded-xl border border-zinc-200 bg-white p-6 shadow-sm sm:p-8"
        >
          <div className="mb-7">
            <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">
              Private dashboard
            </p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-zinc-950">Sign in</h2>
            <p className="mt-2 text-sm leading-6 text-zinc-600">
              Access your content approval queue.
            </p>
          </div>

          <label htmlFor="token" className="mb-2 block text-sm font-medium text-zinc-800">
            Dashboard access token
          </label>
          <input
            id="token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Enter your access token"
            autoComplete="current-password"
            autoFocus
            required
            className="h-11 w-full rounded-lg border border-zinc-300 bg-white px-3 text-sm text-zinc-950 outline-none placeholder:text-zinc-400 transition focus:border-zinc-500 focus:ring-2 focus:ring-zinc-200"
          />
          {error ? (
            <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            className="mt-5 inline-flex h-11 w-full items-center justify-center rounded-lg bg-zinc-950 px-4 text-sm font-medium text-white transition-colors hover:bg-zinc-800 disabled:opacity-60"
          >
            {busy ? 'Signing in…' : 'Continue'}
          </button>
        </form>
      </div>
    </main>
  );
}

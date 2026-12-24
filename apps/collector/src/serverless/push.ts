import type { DraftPost } from '@x-auto/shared';

export async function pushDrafts(apiUrl: string, token: string, drafts: DraftPost[]): Promise<{ accepted: number; duplicates: number; errors: string[] }> {
  const response = await fetch(new URL('/api/queue', apiUrl), {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ drafts }),
    signal: AbortSignal.timeout(25_000),
  });
  const result = await response.json() as { ok?: boolean; accepted?: number; duplicates?: number; errors?: string[]; error?: string };
  if (!response.ok || !result.ok) throw new Error(result.error ?? `Serverless queue push failed (${response.status})`);
  return { accepted: result.accepted ?? 0, duplicates: result.duplicates ?? 0, errors: result.errors ?? [] };
}
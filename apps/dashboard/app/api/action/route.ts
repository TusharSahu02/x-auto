import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { COOKIE, isAuthedCookie, requestAllowed } from '../../../lib/auth';
import { getState, runAction } from '../../../lib/ops';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (!requestAllowed(req)) return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  const jar = await cookies();
  if (!isAuthedCookie(jar.get(COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'Sign in first' }, { status: 401 });
  }
  let body: { action?: unknown; payload?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request body' }, { status: 400 });
  }
  const action = typeof body.action === 'string' ? body.action : '';
  const payload = body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload) ? (body.payload as Record<string, unknown>) : {};
  try {
    const message = await runAction(action, payload);
    return NextResponse.json({ ok: true, message, state: getState() });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message, state: getState() }, { status: 400 });
  }
}

import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { COOKIE, isAuthedCookie, requestAllowed } from '../../../lib/auth';
import { getState } from '../../../lib/ops';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!requestAllowed(req)) return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  const jar = await cookies();
  if (!isAuthedCookie(jar.get(COOKIE)?.value)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, state: getState() });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 500 });
  }
}

import { NextResponse } from 'next/server';
import { COOKIE, requestAllowed } from '../../../lib/auth';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!requestAllowed(req)) return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, '', { httpOnly: true, sameSite: 'strict', path: '/', maxAge: 0 });
  return res;
}

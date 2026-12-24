import { NextResponse } from 'next/server';
import { COOKIE, checkToken, cookieValue, requestAllowed, tokenConfigured } from '../../../lib/auth';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  if (!requestAllowed(req)) return NextResponse.json({ ok: false, error: 'Forbidden' }, { status: 403 });
  if (!tokenConfigured()) {
    return NextResponse.json({ ok: false, error: 'UI_TOKEN is missing or shorter than 8 characters in .env' }, { status: 500 });
  }
  let token = '';
  try {
    const body = (await req.json()) as { token?: unknown };
    token = typeof body.token === 'string' ? body.token : '';
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request body' }, { status: 400 });
  }
  if (!checkToken(token)) return NextResponse.json({ ok: false, error: 'Wrong token' }, { status: 401 });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(COOKIE, cookieValue() as string, {
    httpOnly: true,
    sameSite: 'strict',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

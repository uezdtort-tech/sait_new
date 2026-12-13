// Выдача CSRF-токена для новых сессий (double-submit cookie).
// Вызывается клиентом перед первым mutating-запросом; при активной сессии токен уже установлен.
import { cookies } from 'next/headers';
import { CSRF_COOKIE } from '@/lib/auth/password';
import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

export async function GET() {
  const store = await cookies();
  let token = store.get(CSRF_COOKIE)?.value;
  let issued = false;
  if (!token) {
    token = randomUUID();
    issued = true;
  }
  const response = NextResponse.json({ ok: true, data: { csrf_ready: true, issued } });
  if (issued) {
    response.cookies.set(CSRF_COOKIE, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });
  }
  return response;
}

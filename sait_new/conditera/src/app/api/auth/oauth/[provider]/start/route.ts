// Старт OAuth-входа: GET /api/auth/oauth/{provider}/start?next=/cabinet
// Провайдер настроен → 303 на его страницу авторизации (state/PKCE/nonce в подписанной cookie).
// Не настроен → честный редирект на /login?oauth_unavailable=… (кнопка не «мертвая»).
import { NextResponse } from 'next/server';
import { isOAuthProvider, providerConfigured, OAUTH_LABELS, appBaseUrl, authorizeUrl, createOAuthFlow, seeOther } from '@/lib/auth/oauth';

export const dynamic = 'force-dynamic';

const OAUTH_COOKIE = 'conditera-oauth';

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const base = appBaseUrl(req);
  if (!isOAuthProvider(provider)) {
    return seeOther(`/login?oauth_error=${encodeURIComponent('Неизвестный провайдер входа')}`);
  }
  if (!providerConfigured(provider)) {
    return seeOther(`/login?oauth_unavailable=${encodeURIComponent(OAUTH_LABELS[provider])}`);
  }
  const url = new URL(req.url);
  const next = url.searchParams.get('next') ?? '/cabinet';
  const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/cabinet';
  const flow = createOAuthFlow(provider);
  const dest = authorizeUrl(provider, base, flow);
  const res = new NextResponse(null, { status: 303 });
  res.headers.set('Location', dest);
  res.cookies.set(`${OAUTH_COOKIE}-${provider}`, flow.cookieValue, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    path: `/api/auth/oauth/${provider}/callback`, maxAge: 600,
  });
  res.cookies.set(`${OAUTH_COOKIE}-next`, safeNext, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    path: `/api/auth/oauth/${provider}/callback`, maxAge: 600,
  });
  return res;
}

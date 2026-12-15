import { NextRequest, NextResponse } from 'next/server';

// Middleware по мастер-промпту §5 п.5: /admin/* — только admin, /cabinet/* — авторизованные.
// Проверка «по cookie» здесь только для UX-редиректа; реальная проверка роли/прав — серверная в API и страницах.
const ACCESS_COOKIE = 'conditera-access';

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasAccess = Boolean(req.cookies.get(ACCESS_COOKIE)?.value);

  if ((pathname.startsWith('/cabinet') || pathname.startsWith('/admin')) && !hasAccess) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/cabinet/:path*', '/admin/:path*'],
};

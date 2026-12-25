// Формат ответов API, CSRF (double-submit cookie), rate limiting (in-memory, MVP),
// чтение сессии из cookies в роут-хендлерах.
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE, getSessionUser, type SessionUser } from '@/lib/auth/password';

export type ApiError = { ok: false; error: { code: string; message: string; details?: unknown; request_id: string } };
export type ApiOk<T> = { ok: true; data: T; request_id: string };

export function ok<T>(data: T, init?: ResponseInit): NextResponse {
  return NextResponse.json({ ok: true, data, request_id: randomUUID() }, init);
}

export function fail(code: string, message: string, status = 400, details?: unknown): NextResponse {
  return NextResponse.json({ ok: false, error: { code, message, details, request_id: randomUUID() } }, { status });
}

// Типизированная ошибка для честных ответов из транзакций: бросок внутри withTransaction
// откатывает все изменения, apiHandler превращает её в соответствующий HTTP-ответ
// вместо безличного 500. Системные ошибки (не ApiFailure) по-прежнему уходят в 500 с логом.
export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const HTTP = {
  badRequest: (msg: string, code = 'BAD_REQUEST', details?: unknown) => fail(code, msg, 400, details),
  unauthorized: (msg = 'Требуется вход', code = 'UNAUTHORIZED') => fail(code, msg, 401),
  forbidden: (msg = 'Недостаточно прав', code = 'FORBIDDEN') => fail(code, msg, 403),
  notFound: (msg = 'Не найдено', code = 'NOT_FOUND') => fail(code, msg, 404),
  conflict: (msg: string, code: string, details?: unknown) => fail(code, msg, 409, details),
  server: (msg = 'Внутренняя ошибка сервера', code = 'INTERNAL') => fail(code, msg, 500),
};

// ---------- Cookies helpers ----------
export async function readAccessCookie(): Promise<string | undefined> {
  const store = await cookies();
  return store.get(ACCESS_COOKIE)?.value;
}

export async function currentUser(): Promise<SessionUser | null> {
  const token = await readAccessCookie();
  return getSessionUser(token);
}

// ---------- CSRF ----------
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Same-origin сверка Origin/Referer для браузерных мутаций (ТЗ §10.3): если заголовок
// присутствует, его origin должен совпадать с Host. Сервер-сервер клиенты (без Origin)
// проходят дальше — для них остаётся обязательный double-submit токен.
function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin') ?? null;
  const referer = req.headers.get('referer');
  const source = origin ?? (referer ? new URL(referer).origin : null);
  if (!source) return true;
  const host = req.headers.get('host');
  if (!host) return false;
  try {
    const hostUrl = new URL(`https://${host}`);
    return new URL(source).host === hostUrl.host;
  } catch {
    return false;
  }
}

export async function checkCsrf(req: Request): Promise<boolean> {
  if (SAFE_METHODS.has(req.method)) return true;
  if (!sameOrigin(req)) return false;
  const store = await cookies();
  const cookieToken = store.get(CSRF_COOKIE)?.value;
  const headerToken = req.headers.get('x-csrf-token');
  if (!cookieToken || !headerToken) return false;
  return cookieToken === headerToken;
}

// ---------- Rate limiting (in-memory buckets, MVP по мастер-промпту §10) ----------
type Bucket = { count: number; windowStart: number };
const globalBuckets = globalThis as unknown as { __conditeraRateBuckets?: Map<string, Bucket> };
const buckets = globalBuckets.__conditeraRateBuckets ?? new Map<string, Bucket>();
globalBuckets.__conditeraRateBuckets = buckets;

export function rateLimit(key: string, limit: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  // Множитель только для тестовых/разработческих контуров (CONDITERA_RATE_LIMIT_MULTIPLIER,
  // задаётся в .env.local и в CI): e2e-прогоны бьют с одного IP и ловят честные 429.
  // В production переменная не задаётся — лимиты ослабления не получают.
  const multiplier = Math.max(1, Number(process.env.CONDITERA_RATE_LIMIT_MULTIPLIER) || 1);
  const effectiveLimit = limit * multiplier;
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.windowStart > windowMs) {
    buckets.set(key, { count: 1, windowStart: now });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (b.count >= effectiveLimit) {
    return { allowed: false, retryAfterSec: Math.ceil((b.windowStart + windowMs - now) / 1000) };
  }
  b.count++;
  return { allowed: true, retryAfterSec: 0 };
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0]!.trim();
  return req.headers.get('x-real-ip') || 'unknown';
}

// Стандартная обёртка API-роута: CSRF + rate limit + обработка ошибок
export async function apiHandler(
  req: Request,
  opts: { rate?: { key: string; limit: number; windowMs: number }; mutate?: boolean },
  handler: () => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    if (opts.mutate && !(await checkCsrf(req))) {
      return HTTP.forbidden('CSRF-токен отсутствует или неверен', 'CSRF_INVALID');
    }
    if (opts.rate) {
      const { allowed, retryAfterSec } = rateLimit(opts.rate.key, opts.rate.limit, opts.rate.windowMs);
      if (!allowed) {
        return fail('RATE_LIMITED', `Слишком много запросов, повторите через ${retryAfterSec} с`, 429, { retry_after: retryAfterSec });
      }
    }
    return await handler();
  } catch (e) {
    if (e instanceof ApiFailure) return fail(e.code, e.message, e.status, e.details);
    const err = e as { message?: string; code?: string };
    console.error('[api] unhandled:', err.message, err.code);
    return HTTP.server();
  }
}

export function setAuthCookies(response: NextResponse, accessToken: string, refreshToken: string): NextResponse {
  const secure = process.env.NODE_ENV === 'production';
  response.cookies.set(ACCESS_COOKIE, accessToken, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 });
  response.cookies.set(REFRESH_COOKIE, refreshToken, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 * 24 * 7 });
  // CSRF double-submit: токен генерируется при выдаче сессии
  response.cookies.set(CSRF_COOKIE, randomUUID(), { httpOnly: false, sameSite: 'lax', secure, path: '/', maxAge: 60 * 60 * 24 * 7 });
  return response;
}

export function clearAuthCookies(response: NextResponse): NextResponse {
  // CSRF-кука остаётся: она не привязана к сессии, и её удаление ломает double-submit
  // для следующих запросов страницы (клиент не перевыдаёт токен до перезагрузки).
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE]) {
    response.cookies.set(name, '', { httpOnly: true, path: '/', maxAge: 0 });
  }
  return response;
}

export function money(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: 0 }).format(minor / 100);
}

export function formatMoneyPrecise(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(minor / 100);
}
// Клиентские компоненты импортируют те же функции из '@/lib/money' (без next/server-зависимостей)

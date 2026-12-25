// HS256 JWT и сессии. JWT_SECRET — единственный источник подписи (мастер-промпт §10).
// Пayload-сегмент обязан декодироваться как JSON, иначе ключ/токен невалидны.
// В production секрет обязателен. Проверка ленивая (при первом использовании): сборка
// Next проходит без секрета, а запуск без секрета падает на первом же запросе сессии.
import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';

let cachedSecret: string | null = null;

// Для смежных подписей (OAuth flow-cookie) — тот же секрет и та же политика.
export function jwtSecret(): string {
  if (cachedSecret) return cachedSecret;
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 16) {
    cachedSecret = secret;
    return secret;
  }
  if (process.env.NODE_ENV === 'production' && process.env.CONDITERA_ALLOW_DEV_SECRET !== '1') {
    throw new Error('JWT_SECRET не задан (минимум 16 символов) — работа в production запрещена. Задайте секрет в окружении.');
  }
  cachedSecret = 'dev-only-secret-do-not-use-in-production';
  return cachedSecret;
}

function sign(data: string): string {
  return createHmac('sha256', jwtSecret()).update(data).digest('base64url');
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

export type JwtPayload = {
  sub: string; // user id
  email: string;
  role: 'authenticated';
  aud: 'authenticated'; // аудитория — паритет с JWT GoTrue (Supabase Auth)
  sid: string; // session id
  iat: number;
  exp: number;
};

export function signAccessToken(payload: Omit<JwtPayload, 'iat' | 'exp' | 'aud'>, ttlSeconds = 3600): string {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + ttlSeconds;
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ aud: 'authenticated', ...payload, iat, exp }));
  return `${header}.${body}.${sign(`${header}.${body}`)}`;
}

export function verifyAccessToken(token: string): JwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts as [string, string, string];
  const expected = sign(`${h}.${b}`);
  try {
    const a = Buffer.from(s);
    const e = Buffer.from(expected);
    if (a.length !== e.length || !timingSafeEqual(a, e)) return null;
    const payload = JSON.parse(Buffer.from(b, 'base64url').toString('utf8')) as JwtPayload;
    if (typeof payload.sub !== 'string' || typeof payload.exp !== 'number') return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function newSessionId(): string {
  return randomUUID();
}

export function newOpaqueToken(): string {
  return randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
}

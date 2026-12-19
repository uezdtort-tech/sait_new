// OAuth-провайдеры входа: Yandex ID, VK ID, Google (ТЗ §9.4).
// Секреты только в env (.env.local, вне репозитория). Провайдер без ключей —
// честное состояние «не настроено»: start-маршрут уводит на /login с объяснением.
// Контракты callback: /api/auth/oauth/{yandex|vk|google}/callback.
// Связывание аккаунтов по совпадению email ЗАПРЕЩЕНО (ТЗ §9.4): новая связь создаётся
// только при первом входе через провайдера (подтверждённая идентичность).
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';

export const OAUTH_PROVIDERS = ['yandex', 'vk', 'google'] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

export const OAUTH_LABELS: Record<OAuthProvider, string> = {
  yandex: 'Яндекс',
  vk: 'VK',
  google: 'Google',
};

type ProviderEnv = { clientId?: string; clientSecret?: string };

function env(provider: OAuthProvider): ProviderEnv {
  const map = {
    yandex: { clientId: process.env.YANDEX_CLIENT_ID, clientSecret: process.env.YANDEX_CLIENT_SECRET },
    vk: { clientId: process.env.VK_CLIENT_ID, clientSecret: process.env.VK_CLIENT_SECRET },
    google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET },
  } as const;
  return map[provider];
}

export function providerConfigured(provider: OAuthProvider): boolean {
  const e = env(provider);
  return Boolean(e.clientId && e.clientSecret);
}

export function oauthStatus() {
  return OAUTH_PROVIDERS.map((p) => ({ provider: p, label: OAUTH_LABELS[p], configured: providerConfigured(p) }));
}

// Базовый URL приложения для redirect_uri внешнего провайдера и внутренних возвратов.
export function appBaseUrl(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const proto = req.headers.get('x-forwarded-proto');
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  if (host) return `${proto ?? 'http'}://${host}`;
  return new URL(req.url).origin;
}

// Внутренний редирект относительным Location: NextResponse.redirect в production
// поднимает схему до https и рвёт локальную навигацию.
export function seeOther(location: string): NextResponse {
  const res = new NextResponse(null, { status: 303 });
  res.headers.set('Location', location);
  return res;
}

export function redirectUri(provider: OAuthProvider, base: string): string {
  return `${base}/api/auth/oauth/${provider}/callback`;
}

// --- PKCE (VK ID, Google) и одноразовый state ---

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-do-not-use-in-production';

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

export function createOAuthFlow(provider: OAuthProvider) {
  const state = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(48));
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const nonce = b64url(randomBytes(16));
  const payload = JSON.stringify({ provider, state, verifier, nonce, ts: Date.now() });
  const sig = createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  const cookieValue = `${b64url(Buffer.from(payload))}.${sig}`;
  return { state, verifier, challenge, nonce, cookieValue };
}

export function readOAuthFlow(cookieValue: string | undefined): { provider: string; state: string; verifier: string; nonce: string; ts: number } | null {
  if (!cookieValue || !cookieValue.includes('.')) return null;
  const [data, sig] = cookieValue.split('.');
  if (!data || !sig) return null;
  let payload: string;
  try {
    // Node декодирует base64url и обычным алфавитом base64
    payload = Buffer.from(data, 'base64').toString('utf8');
  } catch {
    return null;
  }
  const expected = createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  if (sig !== expected) return null;
  try {
    const flow = JSON.parse(payload) as { provider: string; state: string; verifier: string; nonce: string; ts: number };
    if (Date.now() - flow.ts > 10 * 60_000) return null; // 10 минут на вход
    return flow;
  } catch {
    return null;
  }
}

// --- Ссылки авторизации ---
// Эндпоинты переопределяются env (YANDEX_AUTHORIZE_URL, VK_TOKEN_URL, GOOGLE_USERINFO_URL, …):
// нужно для приёмочных тестов через mock-провайдера и self-host прокси; по умолчанию — официальные адреса.
function ep(provider: OAuthProvider, name: string, def: string): string {
  return process.env[`${provider.toUpperCase()}_${name}`] ?? def;
}

export function authorizeUrl(provider: OAuthProvider, base: string, flow: { state: string; challenge: string; nonce: string }): string {
  const e = env(provider);
  const redirect = redirectUri(provider, base);
  if (provider === 'yandex') {
    const u = new URL(ep(provider, 'AUTHORIZE_URL', 'https://oauth.yandex.ru/authorize'));
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', e.clientId ?? '');
    u.searchParams.set('redirect_uri', redirect);
    u.searchParams.set('state', flow.state);
    return u.toString();
  }
  if (provider === 'vk') {
    // VK ID: PKCE обязателен
    const u = new URL(ep(provider, 'AUTHORIZE_URL', 'https://id.vk.com/authorize'));
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', e.clientId ?? '');
    u.searchParams.set('redirect_uri', redirect);
    u.searchParams.set('state', flow.state);
    u.searchParams.set('scope', 'email');
    u.searchParams.set('code_challenge', flow.challenge);
    u.searchParams.set('code_challenge_method', 'S256');
    return u.toString();
  }
  // Google (OIDC): state + PKCE + nonce
  const u = new URL(ep(provider, 'AUTHORIZE_URL', 'https://accounts.google.com/o/oauth2/v2/auth'));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', e.clientId ?? '');
  u.searchParams.set('redirect_uri', redirect);
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', flow.state);
  u.searchParams.set('nonce', flow.nonce);
  u.searchParams.set('code_challenge', flow.challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return u.toString();
}

// --- Обмен кода и профиль пользователя ---

export type OAuthProfile = { providerUserId: string; email: string | null; displayName: string; nonce?: string };

async function formPost(url: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  if (!res.ok) throw new Error(`token exchange failed: ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

export async function exchangeCode(provider: OAuthProvider, code: string, base: string, verifier: string): Promise<{ accessToken: string; idToken?: string }> {
  const e = env(provider);
  if (provider === 'yandex') {
    const data = await formPost(ep(provider, 'TOKEN_URL', 'https://oauth.yandex.ru/token'), {
      grant_type: 'authorization_code', code, client_id: e.clientId ?? '', client_secret: e.clientSecret ?? '',
    });
    return { accessToken: String(data.access_token ?? '') };
  }
  if (provider === 'vk') {
    const data = await formPost(ep(provider, 'TOKEN_URL', 'https://id.vk.com/oauth2/auth'), {
      grant_type: 'authorization_code', code, client_id: e.clientId ?? '', client_secret: e.clientSecret ?? '',
      redirect_uri: redirectUri(provider, base), code_verifier: verifier, state: '',
    });
    return { accessToken: String(data.access_token ?? ''), idToken: typeof data.id_token === 'string' ? data.id_token : undefined };
  }
  const data = await formPost(ep(provider, 'TOKEN_URL', 'https://oauth2.googleapis.com/token'), {
    grant_type: 'authorization_code', code, client_id: e.clientId ?? '', client_secret: e.clientSecret ?? '',
    redirect_uri: redirectUri(provider, base), code_verifier: verifier,
  });
  return { accessToken: String(data.access_token ?? ''), idToken: typeof data.id_token === 'string' ? data.id_token : undefined };
}

function decodeJwtPayload(idToken: string): Record<string, unknown> | null {
  try {
    const part = idToken.split('.')[1];
    if (!part) return null;
    return JSON.parse(Buffer.from(part, 'base64').toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function fetchProfile(provider: OAuthProvider, tokens: { accessToken: string; idToken?: string }): Promise<OAuthProfile> {
  if (provider === 'yandex') {
    const res = await fetch(ep(provider, 'INFO_URL', 'https://login.yandex.ru/info'), { headers: { Authorization: `OAuth ${tokens.accessToken}` } });
    if (!res.ok) throw new Error('yandex profile fetch failed');
    const info = (await res.json()) as { id?: string; login?: string; default_email?: string; real_name?: string; first_name?: string; display_name?: string };
    const email = info.default_email ?? (info.login?.includes('@') ? info.login : null);
    return { providerUserId: String(info.id ?? ''), email, displayName: info.real_name ?? info.display_name ?? info.first_name ?? info.login ?? 'Пользователь Яндекс' };
  }
  if (provider === 'vk') {
    // VK ID: профиль через get_user_info
    const res = await fetch(ep(provider, 'USERINFO_URL', 'https://id.vk.com/oauth2/get_user_info'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: tokens.accessToken, client_id: env(provider).clientId }),
    });
    if (!res.ok) throw new Error('vk profile fetch failed');
    const data = (await res.json()) as { user?: { user_id?: string; first_name?: string; last_name?: string; email?: string } };
    const u = data.user ?? {};
    return { providerUserId: String(u.user_id ?? ''), email: u.email ?? null, displayName: [u.first_name, u.last_name].filter(Boolean).join(' ') || 'Пользователь VK' };
  }
  // Google: OIDC userinfo; nonce сверяем с id_token
  const res = await fetch(ep(provider, 'USERINFO_URL', 'https://openidconnect.googleapis.com/v1/userinfo'), { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
  if (!res.ok) throw new Error('google profile fetch failed');
  const info = (await res.json()) as { sub?: string; email?: string; name?: string };
  const idPayload = tokens.idToken ? decodeJwtPayload(tokens.idToken) : null;
  const nonce = typeof idPayload?.nonce === 'string' ? idPayload.nonce : undefined;
  return { providerUserId: String(info.sub ?? ''), email: info.email ?? null, displayName: info.name ?? 'Пользователь Google', nonce };
}

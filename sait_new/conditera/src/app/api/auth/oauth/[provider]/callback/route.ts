// Callback OAuth-входа: GET /api/auth/oauth/{provider}/callback?code=…&state=…
// ТЗ §9.4: state/PKCE/nonce проверяются, аккаунт НЕ связывается по совпадению email.
// Идентичность найдена → сессия. Нет → новый аккаунт (если email уникален) или честный отказ.
// Все внутренние редиректы — относительным Location (см. seeOther).
import { NextResponse } from 'next/server';
import { query, queryOne, withTransaction } from '@/lib/db';
import { createSession } from '@/lib/auth/password';
import { isOAuthProvider, OAUTH_LABELS, appBaseUrl, readOAuthFlow, exchangeCode, fetchProfile, seeOther, type OAuthProvider } from '@/lib/auth/oauth';
import { setAuthCookies } from '@/lib/http';
import { randomUUID } from 'node:crypto';

export const dynamic = 'force-dynamic';

const OAUTH_COOKIE = 'conditera-oauth';

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: raw } = await params;
  const base = appBaseUrl(req);
  if (!isOAuthProvider(raw)) return seeOther('/login?oauth_error=' + encodeURIComponent('Неизвестный провайдер входа'));
  const provider = raw as OAuthProvider;

  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const providerError = url.searchParams.get('error');
  const flowCookie = req.headers.get('cookie')?.match(new RegExp(`${OAUTH_COOKIE}-${provider}=([^;]+)`))?.[1];
  const nextCookie = req.headers.get('cookie')?.match(new RegExp(`${OAUTH_COOKIE}-next=([^;]+)`))?.[1];
  const flow = readOAuthFlow(flowCookie ? decodeURIComponent(flowCookie) : undefined);
  const next = nextCookie ? decodeURIComponent(nextCookie) : '/cabinet';

  const cleanup = (res: NextResponse) => {
    res.cookies.set(`${OAUTH_COOKIE}-${provider}`, '', { path: `/api/auth/oauth/${provider}/callback`, maxAge: 0 });
    res.cookies.set(`${OAUTH_COOKIE}-next`, '', { path: `/api/auth/oauth/${provider}/callback`, maxAge: 0 });
    return res;
  };

  if (providerError || !code || !state) {
    return cleanup(seeOther(`/login?oauth_error=${encodeURIComponent(providerError ? `Провайдер ${OAUTH_LABELS[provider]} отклонил вход: ${providerError}` : 'Провайдер не передал код авторизации')}`));
  }
  if (!flow || flow.provider !== provider || flow.state !== state) {
    return cleanup(seeOther(`/login?oauth_error=${encodeURIComponent('OAuth-сессия недействительна или истекла. Повторите вход.')}`));
  }

  try {
    const tokens = await exchangeCode(provider, code, base, flow.verifier);
    const profile = await fetchProfile(provider, tokens);
    if (profile.nonce && profile.nonce !== flow.nonce) {
      return cleanup(seeOther('/login?oauth_error=' + encodeURIComponent('OIDC-проверка nonce не пройдена')));
    }
    if (!profile.providerUserId) {
      return cleanup(seeOther(`/login?oauth_error=${encodeURIComponent(`Провайдер ${OAUTH_LABELS[provider]} не передал идентификатор пользователя`)}`));
    }

    const identity = await queryOne<{ user_id: string }>(
      `select user_id from auth.identities where provider = $1 and provider_user_id = $2`,
      [provider, profile.providerUserId]
    );

    let userId = identity?.user_id;
    if (!userId) {
      if (!profile.email) {
        return cleanup(seeOther(`/login?oauth_error=${encodeURIComponent(`Провайдер ${OAUTH_LABELS[provider]} не передал адрес почты — вход невозможен`)}`));
      }
      const email = profile.email.toLowerCase();
      const existing = await queryOne<{ id: string }>(`select id from auth.users where email = $1`, [email]);
      if (existing) {
        // ТЗ §9.4: автосвязка по email запрещена
        return cleanup(seeOther('/login?oauth_error=' + encodeURIComponent('Существует аккаунт с этой почтой. Войдите по паролю — привязка провайдера выполняется из профиля.')));
      }
      userId = randomUUID();
      await withTransaction(async (c) => {
        await c.query(
          `insert into auth.users(id, email, email_confirmed_at, raw_user_meta_data) values ($1,$2,now(),$3::jsonb)`,
          [userId, email, JSON.stringify({ display_name: profile.displayName })]
        );
        await c.query(`insert into public.profiles(id, display_name, active_role_context) values ($1,$2,'client')`, [userId, profile.displayName]);
        await c.query(`insert into public.user_roles(user_id, role_id) select $1, id from public.roles where slug='client' on conflict (user_id, role_id) do nothing`, [userId]);
        await c.query(`insert into public.loyalty_accounts(user_id) values ($1) on conflict (user_id) do nothing`, [userId]);
        // Приветственный бонус — как в парольной регистрации (registerUser); account_id = user_id
        await c.query(
          `insert into public.loyalty_transactions(account_id, delta, reason, idempotency_key)
           values ($1, 100, 'Приветственный бонус за регистрацию', $2)
           on conflict (idempotency_key) do nothing`,
          [userId, `welcome-bonus:${userId}`]
        );
        await c.query(`update public.loyalty_accounts set points = points + 100 where user_id = $1`, [userId]);
        await c.query(
          `insert into auth.identities(user_id, provider, provider_user_id, email, display_name, raw_profile)
           values ($1,$2,$3,$4,$5,$6::jsonb)`,
          [userId, provider, profile.providerUserId, email, profile.displayName, JSON.stringify({ name: profile.displayName })]
        );
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'user.register.oauth','user',$1::text)`, [userId]);
      });
    } else {
      await query(
        `update auth.identities set last_used_at = now() where provider = $1 and provider_user_id = $2`,
        [provider, profile.providerUserId]
      );
      await query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'user.login.oauth','user',$1::text)`, [userId]);
    }
    if (!userId) return cleanup(seeOther('/login?oauth_error=' + encodeURIComponent('Не удалось определить аккаунт')));

    const account = await queryOne<{ account_state: string | null }>(
      `select p.account_state from public.profiles p where p.id = $1`,
      [userId]
    );
    if (account?.account_state === 'suspended') {
      return cleanup(seeOther('/login?oauth_error=' + encodeURIComponent('Учётная запись заблокирована')));
    }

    const session = await createSession(userId, profile.email ?? '');
    await query(`update auth.users set last_sign_in_at = now() where id = $1`, [userId]);
    const dest = next.startsWith('/') && !next.startsWith('//') ? next : '/cabinet';
    const res = seeOther(dest);
    setAuthCookies(res, session.accessToken, session.refreshToken);
    return cleanup(res);
  } catch (e) {
    return cleanup(seeOther(`/login?oauth_error=${encodeURIComponent(`Ошибка OAuth-входа: ${(e as Error).message.slice(0, 120)}`)}`));
  }
}

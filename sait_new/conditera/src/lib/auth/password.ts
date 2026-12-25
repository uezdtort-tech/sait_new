// Регистрация, вход, сессии и восстановление пароля.
// Password hashing — bcrypt (совместимо с контрактом GoTrue encrypted_password).
// Recovery-токены — только одноразовые, в auth.users.recovery_token; собственные пароли/постоянные токены не хранятся.
import bcrypt from 'bcryptjs';
import { randomUUID } from 'node:crypto';
import { query, queryOne, withTransaction } from '@/lib/db';
import { signAccessToken, verifyAccessToken, newSessionId, newOpaqueToken, type JwtPayload } from './jwt';

export const ACCESS_COOKIE = 'conditera-access';
export const REFRESH_COOKIE = 'conditera-refresh';
export const CSRF_COOKIE = 'conditera-csrf';
export const SESSION_TTL_HOURS = 24 * 7;
export const ACCESS_TTL_SECONDS = 60 * 60;

export type SessionUser = {
  id: string;
  email: string;
  display_name: string;
  active_role_context: string;
  account_state: string;
  roles: string[];
  permissions: string[];
};

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hash: string | null): boolean {
  if (!hash) return false;
  return bcrypt.compareSync(password, hash);
}

// Роли, доступные при регистрации (остальные — только назначением администратором)
const REGISTRATION_ROLES = new Set(['conditer', 'courier']);

export async function registerUser(
  email: string,
  password: string,
  displayName: string,
  opts: { phone?: string | null; role?: string | null } = {}
): Promise<{ ok: true; userId: string } | { ok: false; code: string; message: string }> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) return { ok: false, code: 'INVALID_EMAIL', message: 'Некорректный адрес электронной почты' };
  if (password.length < 8) return { ok: false, code: 'WEAK_PASSWORD', message: 'Пароль должен быть не короче 8 символов' };
  if (!displayName.trim()) return { ok: false, code: 'INVALID_NAME', message: 'Укажите имя' };
  const phone = opts.phone?.trim() || null;
  if (phone && !/^\+?[0-9()\s-]{6,20}$/.test(phone)) return { ok: false, code: 'INVALID_PHONE', message: 'Некорректный телефон' };
  const roleSlug = opts.role && REGISTRATION_ROLES.has(opts.role) ? opts.role : null;
  if (opts.role && opts.role !== 'client' && !roleSlug) {
    return { ok: false, code: 'INVALID_ROLE', message: 'Такая роль недоступна при регистрации' };
  }

  const existing = await queryOne<{ id: string }>(`select id from auth.users where email = $1`, [normalized]);
  if (existing) return { ok: false, code: 'EMAIL_TAKEN', message: 'Пользователь с такой почтой уже зарегистрирован' };

  const userId = randomUUID();
  await withTransaction(async (c) => {
    await c.query(
      `insert into auth.users(id, email, encrypted_password, email_confirmed_at, raw_user_meta_data)
       values ($1,$2,$3, now(), $4::jsonb)`,
      [userId, normalized, hashPassword(password), JSON.stringify({ display_name: displayName.trim() })]
    );
    await c.query(
      `insert into public.profiles(id, display_name, phone, active_role_context) values ($1,$2,$3,$4)`,
      [userId, displayName.trim(), phone, roleSlug ?? 'client']
    );
    // Роль client назначается по умолчанию; выбранная при регистрации добавляется поверх
    await c.query(
      `insert into public.user_roles(user_id, role_id)
       select $1, id from public.roles where slug in ('client', $2)
       on conflict (user_id, role_id) do nothing`,
      [userId, roleSlug ?? 'client']
    );
    await c.query(
      `insert into public.loyalty_accounts(user_id) values ($1) on conflict (user_id) do nothing`,
      [userId]
    );
    // Приветственный бонус
    await c.query(
      `insert into public.loyalty_transactions(account_id, delta, reason, idempotency_key)
       values ($1, 100, 'Приветственный бонус за регистрацию', $2)
       on conflict (idempotency_key) do nothing`,
      [userId, `welcome-bonus:${userId}`]
    );
    await c.query(`update public.loyalty_accounts set points = points + 100 where user_id = $1`, [userId]);
    await c.query(
      `insert into public.outbox_events(event_type, payload, idempotency_key)
       values ('user.registered', $1::jsonb, $2)`,
      [JSON.stringify({ user_id: userId, display_name: displayName.trim() }), `user-registered:${userId}`]
    );
    await c.query(
      `insert into public.audit_log(actor_user_id, action, target_type, target_id)
       values ($1::uuid, 'user.register', 'user', $1::text)`,
      [userId]
    );
  });

  return { ok: true, userId };
}

export async function loginUser(email: string, password: string): Promise<{ ok: true; userId: string; accessToken: string; refreshToken: string; sessionId: string } | { ok: false; code: string; message: string }> {
  const normalized = email.trim().toLowerCase();
  const user = await queryOne<{ id: string; email: string; encrypted_password: string | null; account_state: string }>(
    `select u.id, u.email, u.encrypted_password, p.account_state
     from auth.users u left join public.profiles p on p.id = u.id
     where u.email = $1`,
    [normalized]
  );
  if (!user || !verifyPassword(password, user.encrypted_password)) {
    return { ok: false, code: 'INVALID_CREDENTIALS', message: 'Неверная почта или пароль' };
  }
  if (user.account_state === 'suspended') {
    return { ok: false, code: 'ACCOUNT_SUSPENDED', message: 'Учётная запись заблокирована' };
  }
  const session = await createSession(user.id, user.email);
  await query(`update auth.users set last_sign_in_at = now() where id = $1`, [user.id]);
  await query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'user.login','user',$1::text)`, [user.id]);
  return { ok: true, userId: user.id, ...session };
}

export async function createSession(userId: string, email: string): Promise<{ accessToken: string; refreshToken: string; sessionId: string }> {
  const sessionId = newSessionId();
  const refreshToken = newOpaqueToken();
  await query(
    `insert into auth.sessions(id, user_id) values ($1,$2)`,
    [sessionId, userId]
  );
  await query(
    `insert into auth.refresh_tokens(user_id, token, session_id) values ($1,$2,$3)`,
    [userId, refreshToken, sessionId]
  );
  const accessToken = signAccessToken({ sub: userId, email, role: 'authenticated', sid: sessionId }, ACCESS_TTL_SECONDS);
  return { accessToken, refreshToken, sessionId };
}

// Чтение пользователя и ЕГО РЕАЛЬНЫХ прав из БД (JWT не источник прав)
export async function getSessionUser(accessToken: string | undefined): Promise<SessionUser | null> {
  if (!accessToken) return null;
  const payload = verifyAccessToken(accessToken);
  if (!payload) return null;
  return await loadUserById(payload.sub);
}

export async function loadUserById(userId: string): Promise<SessionUser | null> {
  const rows = await queryOne<{
    id: string; email: string; display_name: string; active_role_context: string; account_state: string;
  }>(
    `select u.id, u.email, p.display_name, p.active_role_context, coalesce(p.account_state,'active') as account_state
     from auth.users u join public.profiles p on p.id = u.id
     where u.id = $1`,
    [userId]
  );
  if (!rows) return null;
  const roles = await query<{ slug: string }>(
    `select r.slug from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = $1`,
    [userId]
  );
  const permissions = await query<{ slug: string }>(
    `select distinct p.slug from public.user_roles ur
     join public.role_permissions rp on rp.role_id = ur.role_id
     join public.permissions p on p.id = rp.permission_id
     where ur.user_id = $1`,
    [userId]
  );
  return {
    id: rows.id,
    email: rows.email,
    display_name: rows.display_name,
    active_role_context: rows.active_role_context,
    account_state: rows.account_state,
    roles: roles.map((r) => r.slug),
    permissions: permissions.map((p) => p.slug),
  };
}

export async function rotateRefreshToken(refreshToken: string): Promise<{ ok: true; accessToken: string; refreshToken: string } | { ok: false; message: string }> {
  const row = await queryOne<{ user_id: string; email: string; revoked: boolean; session_id: string }>(
    `select rt.user_id, rt.revoked, rt.session_id, u.email
     from auth.refresh_tokens rt join auth.users u on u.id = rt.user_id
     where rt.token = $1`,
    [refreshToken]
  );
  if (!row || row.revoked) return { ok: false, message: 'Refresh-токен недействителен' };
  await query(`update auth.refresh_tokens set revoked = true, updated_at = now() where token = $1`, [refreshToken]);
  const newRefresh = newOpaqueToken();
  await query(`insert into auth.refresh_tokens(user_id, token, session_id) values ($1,$2,$3)`, [row.user_id, newRefresh, row.session_id]);
  const payload: Omit<JwtPayload, 'iat' | 'exp' | 'aud'> = { sub: row.user_id, email: row.email, role: 'authenticated', sid: row.session_id };
  return { ok: true, accessToken: signAccessToken(payload, ACCESS_TTL_SECONDS), refreshToken: newRefresh };
}

export async function revokeSession(sessionId: string): Promise<void> {
  await query(`update auth.refresh_tokens set revoked = true, updated_at = now() where session_id = $1`, [sessionId]);
  await query(`update auth.sessions set revoked_at = now() where id = $1`, [sessionId]);
}

// Восстановление пароля: одноразовый recovery-токен в auth.users (владелец — auth-контур)
export async function requestPasswordRecovery(email: string): Promise<{ ok: boolean; message: string; devToken?: string }> {
  const normalized = email.trim().toLowerCase();
  const user = await queryOne<{ id: string }>(`select id from auth.users where email = $1`, [normalized]);
  // Не раскрываем существование адреса
  if (!user) return { ok: true, message: 'Если адрес зарегистрирован, письмо отправлено' };
  const smtpConfigured = Boolean(process.env.SMTP_HOST);
  // Маркер не-production развёртывания (dev/тестовая изолированная среда). В реальном
  // production переменная CONDITERA_ALLOW_DEV_SECRET не задаётся.
  const devDeployment = process.env.NODE_ENV !== 'production' || process.env.CONDITERA_ALLOW_DEV_SECRET === '1';
  // Production без SMTP: восстановление по почте НЕДОСТУПНО — токен восстановления
  // не создаётся вовсе (иначе любой мог бы сбросить чужой пароль). Честный отказ
  // вместо имитации доставки письма.
  if (!smtpConfigured && !devDeployment) {
    return {
      ok: false,
      message: 'Восстановление пароля временно недоступно: почтовый сервис не настроен. Обратитесь в поддержку.',
    };
  }
  const token = newOpaqueToken();
  await query(
    `update auth.users set recovery_token = $2, recovery_token_created_at = now(), recovery_sent_at = now() where id = $1`,
    [user.id, token]
  );
  await query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'auth.recovery_requested','user',$1::text)`, [user.id]);
  if (!smtpConfigured) {
    // Dev-среда: токен выдан, доставка SMTP недоступна. Токен возвращается в ответе
    // ТОЛЬКО для проверки сценария восстановления в локальной среде.
    return {
      ok: true,
      message: 'SMTP не настроен: письмо не отправлено. В dev-среде токен восстановления возвращён в ответе API.',
      devToken: token,
    };
  }
  return { ok: true, message: 'Письмо со ссылкой восстановления отправлено' };
}

export async function resetPassword(token: string, newPassword: string): Promise<{ ok: boolean; message: string }> {
  if (newPassword.length < 8) return { ok: false, message: 'Пароль должен быть не короче 8 символов' };
  const user = await queryOne<{ id: string }>(
    `select id from auth.users
     where recovery_token = $1
       and recovery_token_created_at > now() - interval '1 hour'`,
    [token]
  );
  if (!user) return { ok: false, message: 'Ссылка восстановления недействительна или истекла' };
  await query(`update auth.users set encrypted_password = $2, recovery_token = null where id = $1`, [user.id, hashPassword(newPassword)]);
  // Все сессии отзываются после смены пароля
  await query(`update auth.refresh_tokens set revoked = true where user_id = $1`, [user.id]);
  await query(`update auth.sessions set revoked_at = now() where user_id = $1 and revoked_at is null`, [user.id]);
  await query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1::uuid,'auth.password_reset','user',$1::text)`, [user.id]);
  await query(
    `insert into public.outbox_events(event_type, payload) values ('auth.password_reset', $1::jsonb)`,
    [JSON.stringify({ user_id: user.id })]
  );
  return { ok: true, message: 'Пароль изменён. Все сессии завершены — войдите заново.' };
}

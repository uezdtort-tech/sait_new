// ЕДИНАЯ точка проверки прав: can(user, permission). Вызывается в каждом API-роуте,
// который что-то меняет. Клиентские проверки — только для UX.
import type { SessionUser } from '@/lib/auth/password';
import { query, queryOne } from '@/lib/db';

export function can(user: SessionUser | null, permission: string): boolean {
  if (!user) return false;
  if (user.account_state !== 'active') return false;
  return user.permissions.includes(permission);
}

export function hasRole(user: SessionUser | null, role: string): boolean {
  if (!user) return false;
  return user.roles.includes(role);
}

export function isAdminScoped(user: SessionUser | null): boolean {
  return hasRole(user, 'admin') || hasRole(user, 'super_admin');
}

// Ресурсный scope: проверка владения объектом (ownership) в дополнение к permission
export async function assertOwnership(userId: string, table: string, resourceId: string, ownerColumn: string): Promise<boolean> {
  const allowedTables = new Set(['products', 'recipes', 'orders']);
  if (!allowedTables.has(table)) throw new Error('TABLE_NOT_ALLOWED');
  const row = await queryOne(`select ${ownerColumn} as owner from public.${table} where id = $1`, [resourceId]);
  return row?.owner === userId;
}

// Смена роли — только уполномоченный администратор, с аудитом
export async function adminSetRole(actorId: string, targetUserId: string, roleSlug: string): Promise<void> {
  const role = await queryOne<{ id: number }>(`select id from public.roles where slug = $1`, [roleSlug]);
  if (!role) throw new Error('ROLE_NOT_FOUND');
  await query(`insert into public.user_roles(user_id, role_id, granted_by) values ($1,$2,$3) on conflict (user_id, role_id) do nothing`, [targetUserId, role.id, actorId]);
}

export async function adminRemoveRole(actorId: string, targetUserId: string, roleSlug: string): Promise<void> {
  const role = await queryOne<{ id: number }>(`select id from public.roles where slug = $1`, [roleSlug]);
  if (!role) throw new Error('ROLE_NOT_FOUND');
  await query(`delete from public.user_roles where user_id = $1 and role_id = $2`, [targetUserId, role.id]);
}

export async function listRoles(): Promise<{ slug: string; title: string }[]> {
  return query(`select slug, title from public.roles order by slug`);
}

// Обновление активного контекста роли (UX-переключатель; права проверяются сервером отдельно)
export async function setActiveRoleContext(userId: string, roleSlug: string): Promise<boolean> {
  const owned = await queryOne(`select 1 from public.user_roles ur join public.roles r on r.id = ur.role_id where ur.user_id = $1 and r.slug = $2`, [userId, roleSlug]);
  if (!owned) return false;
  await query(`update public.profiles set active_role_context = $2, updated_at = now() where id = $1`, [userId, roleSlug]);
  return true;
}

export async function logAudit(actorId: string | null, action: string, targetType?: string, targetId?: string, meta?: unknown): Promise<void> {
  await query(
    `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
     values ($1,$2,$3,$4,$5::jsonb)`,
    [actorId, action, targetType ?? null, targetId ?? null, meta ? JSON.stringify(meta) : null]
  );
}

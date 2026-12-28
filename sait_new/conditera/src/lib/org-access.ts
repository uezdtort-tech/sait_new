// §3: организационные полномочия. Источник истины — БД (organization_members.role,
// organizations.owner_user_id); эта карта зеркалит SQL-функции org_member_role /
// org_member_can из миграции 20270103000000_org_orders.sql. Роль на клиенте
// не считается доказательством полномочий — все проверки серверные.
import { queryOne } from '@/lib/db';

export type OrgRole = 'owner' | 'admin' | 'manager' | 'executor' | 'observer';
export type OrgCapability = 'orders_view' | 'orders_act' | 'orders_assign' | 'owner_only';

// Карта ролей → возможностей (дублирует org_member_can в SQL; держать синхронно)
const ROLE_CAPS: Record<OrgRole, OrgCapability[]> = {
  owner: ['orders_view', 'orders_act', 'orders_assign', 'owner_only'],
  admin: ['orders_view', 'orders_act', 'orders_assign', 'owner_only'],
  manager: ['orders_view', 'orders_act', 'orders_assign'],
  executor: ['orders_view', 'orders_act'],
  observer: ['orders_view'],
};

export function roleCan(role: OrgRole | null, cap: OrgCapability): boolean {
  return role !== null && ROLE_CAPS[role].includes(cap);
}

// Роль пользователя в организации (active member или владелец), null — нет доступа
export async function orgRoleFor(orgId: string, userId: string): Promise<OrgRole | null> {
  if (!orgId) return null;
  const row = await queryOne<{ role: OrgRole | null }>(
    `select public.org_member_role($1::uuid, $2::uuid) as role`,
    [orgId, userId]
  );
  return row?.role ?? null;
}

export async function orgCan(orgId: string, userId: string, cap: OrgCapability): Promise<boolean> {
  const role = await orgRoleFor(orgId, userId);
  return roleCan(role, cap);
}

// Доступ к заказу для стороны продавца: владелец заказа (conditer_id) или
// участник организации с orders_act. Возвращает роль, если доступ есть.
export async function conditerAccess(
  order: { conditer_id: string; org_id: string | null },
  userId: string
): Promise<'owner' | OrgRole | null> {
  if (order.conditer_id === userId) return 'owner';
  if (order.org_id) {
    const role = await orgRoleFor(order.org_id, userId);
    if (role && roleCan(role, 'orders_act')) return role;
  }
  return null;
}

// Доступ только на просмотр (история заказа, наблюдатель и т.п.)
export async function conditerViewAccess(
  order: { conditer_id: string; org_id: string | null },
  userId: string
): Promise<'owner' | OrgRole | null> {
  if (order.conditer_id === userId) return 'owner';
  if (order.org_id) {
    const role = await orgRoleFor(order.org_id, userId);
    if (role && roleCan(role, 'orders_view')) return role;
  }
  return null;
}

import { currentUser } from '@/lib/http';
import { query, queryOne } from '@/lib/db';
import { CabinetDashboard } from '@/components/cabinet-dashboard';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Личный кабинет' };

type OrderRow = { id: string; status: string; total_minor: string; counterparty: string; my_role: string; created_at: string; payment_method_hint: string | null };

export default async function CabinetPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet');

  const orders = await query<OrderRow>(
    `select o.id, o.status, o.total_minor, o.created_at, o.payment_method_hint,
            case when o.client_id = $1 then 'client' else 'conditer' end as my_role,
            pr.display_name as counterparty
     from public.orders o
     join public.profiles pr on pr.id = case when o.client_id = $1 then o.conditer_id else o.client_id end
     where (o.client_id = $1 or o.conditer_id = $1)
     order by o.created_at desc limit 20`,
    [user.id]
  );

  const loyalty = await queryOne<{ points: string }>(`select points from public.loyalty_accounts where user_id = $1`, [user.id]);
  const myProducts = await query<{ count: string }>(`select count(*) as count from public.products where conditer_id = $1`, [user.id]);
  const unreadNotifications = await query<{ count: string }>(
    `select count(*) as count from public.in_app_notifications where user_id = $1 and read_at is null`,
    [user.id]
  );

  return (
    <CabinetDashboard
      user={{ name: user.display_name, roles: user.roles, activeRole: user.active_role_context, permissions: user.permissions }}
      orders={orders.map((o) => ({ ...o, total_minor: Number(o.total_minor), created_at: String(o.created_at) }))}
      loyaltyPoints={Number(loyalty?.points ?? 0)}
      myProductsCount={Number(myProducts[0]?.count ?? 0)}
      unreadNotifications={Number(unreadNotifications[0]?.count ?? 0)}
    />
  );
}

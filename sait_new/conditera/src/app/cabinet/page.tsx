import { currentUser } from '@/lib/http';
import { query, queryOne } from '@/lib/db';
import { CabinetDashboard } from '@/components/cabinet-dashboard';
import { WorkspaceShell } from '@/components/workspace/workspace-shell';
import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Личный кабинет' };

type ServiceRequestData = {
  base_price_minor?: number; event_date?: string | null; participants?: number | null;
  wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[];
  agreed_terms?: string; agreed_lead?: string; agreed_message?: string;
};
type ProposalData = { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string };
type ReorderItem = { productId: string; slug: string; title: string; priceMinor: number; qty: number; conditerId: string; conditerName: string };
type OrderRow = {
  id: string; status: string; total_minor: string; counterparty: string; my_role: string; created_at: string;
  payment_method_hint: string | null; kind: 'cart' | 'service';
  has_production_spec?: boolean;
  service_request: ServiceRequestData | null; proposal: ProposalData | null;
  items: ReorderItem[] | null;
  has_review?: boolean;
  org_id: string | null; org_name: string | null;
  assigned_user_id: string | null; assigned_name: string | null;
};

export default async function CabinetPage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet');

  const orders = await query<OrderRow>(
    `select o.id, o.status, o.total_minor, o.created_at, o.payment_method_hint, o.kind, o.fulfilment_photos, o.service_request,
            (o.production_spec <> '{}'::jsonb) as has_production_spec,
            case when o.client_id = $1 then 'client' else 'conditer' end as my_role,
            pr.display_name as counterparty,
            (select to_jsonb(x) from (
               select op.price_minor, op.lead_note, op.terms, op.message, op.status, op.created_at
               from public.order_proposals op where op.order_id = o.id
               order by op.created_at desc limit 1
             ) x) as proposal,
            (select coalesce(jsonb_agg(jsonb_build_object(
               'productId', oi.product_id, 'slug', p.slug, 'title', oi.title_snapshot,
               'priceMinor', oi.unit_price_minor, 'qty', oi.qty,
               'conditerId', o.conditer_id, 'conditerName', pr.display_name
             )), '[]'::jsonb)
             from public.order_items oi
             left join public.products p on p.id = oi.product_id
             where oi.order_id = o.id) as items,
            exists (select 1 from public.reviews r where r.order_id = o.id) as has_review,
            -- Организационная модель (§4/§5): участник организации видит заказы мастерской
            -- по своим полномочиям; org-контекст — для фильтров и назначения ответственного
            o.org_id,
            (select org.display_name from public.organizations org where org.id = o.org_id) as org_name,
            o.assigned_user_id,
            (select ap.display_name from public.profiles ap where ap.id = o.assigned_user_id) as assigned_name
     from public.orders o
     join public.profiles pr on pr.id = case when o.client_id = $1 then o.conditer_id else o.client_id end
     where o.client_id = $1
        or o.conditer_id = $1
        or (o.org_id is not null and public.org_member_can(o.org_id, $1::uuid, 'orders_view'))
     order by o.created_at desc limit 20`,
    [user.id]
  );

  const loyalty = await queryOne<{ points: string }>(`select points from public.loyalty_accounts where user_id = $1`, [user.id]);
  const myProducts = await query<{ count: string }>(`select count(*) as count from public.products where conditer_id = $1`, [user.id]);
  const unreadNotifications = await query<{ count: string }>(
    `select count(*) as count from public.in_app_notifications where user_id = $1 and read_at is null`,
    [user.id]
  );
  // Реальный заработок кондитера: сумма завершённых заказов (прямые расчёты, платформа деньги не удерживает)
  const earnings = await queryOne<{ earned: string; done: string }>(
    `select coalesce(sum(total_minor), 0)::text as earned, count(*)::text as done
     from public.orders where conditer_id = $1 and status = 'completed'`,
    [user.id]
  );

  const space = user.roles.includes('admin') || user.roles.includes('super_admin')
    ? 'admin' as const
    : user.roles.includes('studio')
      ? 'studio' as const
      : user.roles.includes('conditer')
        ? 'conditer' as const
        : 'buyer' as const;
  return (
    <WorkspaceShell space={space} roles={user.roles} userName={user.display_name}>
      <CabinetDashboard
      user={{ name: user.display_name, roles: user.roles, activeRole: user.active_role_context, permissions: user.permissions }}
      orders={orders.map((o) => ({ ...o, total_minor: Number(o.total_minor), created_at: String(o.created_at), service_request: o.service_request ?? null, proposal: o.proposal ?? null }))}
      loyaltyPoints={Number(loyalty?.points ?? 0)}
      myProductsCount={Number(myProducts[0]?.count ?? 0)}
      unreadNotifications={Number(unreadNotifications[0]?.count ?? 0)}
        earnings={{ earned: Number(earnings?.earned ?? 0), done: Number(earnings?.done ?? 0) }}
      />
    </WorkspaceShell>
  );
}

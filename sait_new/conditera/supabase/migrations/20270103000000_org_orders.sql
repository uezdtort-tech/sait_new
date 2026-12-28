-- §2–§6: организационная принадлежность заказов.
-- Заказ организации привязан к org_id (источник истины принадлежности), conditer_id
-- сохраняется как пользователь, от которого пришёл заказ (обратная совместимость частных
-- кондитеров). Ответственный сотрудник — assigned_user_id, не меняет владельца заказа.
-- Миграция безопасная: только добавление nullable-колонок и бэкфилл по ДОСТОВЕРНЫМ связям
-- (order_items → products.org_id), никаких предположений о принадлежности.

-- 1) Роль участника организации: полномочия задаются ролью (серверная карта в src/lib/org-access.ts)
alter table public.organization_members
  add column if not exists role text not null default 'observer'
  check (role in ('owner','admin','manager','executor','observer'));

-- Роль владельца организации — достоверная связь owner_user_id
update public.organization_members m
   set role = 'owner'
  from public.organizations o
 where o.id = m.organization_id and o.owner_user_id = m.user_id and m.role <> 'owner';

-- 2) Заказы: организация-продавец + ответственный сотрудник
alter table public.orders
  add column if not exists org_id uuid references public.organizations(id) on delete set null;
alter table public.orders
  add column if not exists assigned_user_id uuid references auth.users(id) on delete set null;
create index if not exists orders_org_idx on public.orders(org_id, created_at);
create index if not exists orders_assigned_idx on public.orders(assigned_user_id) where assigned_user_id is not null;

-- 3) Бэкфилл org_id ТОЛЬКО по достоверной связи: товар принадлежит организации
update public.orders o
   set org_id = src.org_id
  from (
    select distinct oi.order_id, p.org_id
      from public.order_items oi
      join public.products p on p.id = oi.product_id
     where p.org_id is not null
  ) src
 where o.org_id is null;

-- 4) SQL-проверка полномочий участника (используется RLS и серверными функциями).
--    Источник истины — таблицы organization_members/organizations, не JWT.
create or replace function public.org_member_role(p_org_id uuid, p_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce(
    (select m.role from public.organization_members m
      where m.organization_id = p_org_id and m.user_id = p_user_id and m.status = 'active'),
    case when exists (select 1 from public.organizations o
                      where o.id = p_org_id and o.owner_user_id = p_user_id)
      then 'owner' end
  )
$$;

create or replace function public.org_member_can(p_org_id uuid, p_user_id uuid, p_capability text)
returns boolean language sql stable security definer set search_path = public as $$
  select case public.org_member_role(p_org_id, p_user_id)
    when 'owner' then p_capability <> 'owner_only'
    when 'admin' then p_capability <> 'owner_only'
    when 'manager' then p_capability in ('orders_view','orders_act','orders_assign')
    when 'executor' then p_capability in ('orders_view','orders_act')
    when 'observer' then p_capability in ('orders_view')
    else false
  end
$$;

-- 5) RLS: участники организации видят заказы своей организации; изменение — по полномочиям
drop policy if exists rls_orders_read_org_members on public.orders;
create policy rls_orders_read_org_members on public.orders for select to authenticated
  using (org_id is not null and public.org_member_can(org_id, auth.uid(), 'orders_view'));

drop policy if exists rls_orders_update_org_members on public.orders;
create policy rls_orders_update_org_members on public.orders for update to authenticated
  using (org_id is not null and public.org_member_can(org_id, auth.uid(), 'orders_act'));

drop policy if exists rls_orders_delete_org_owner on public.orders;
create policy rls_orders_delete_org_owner on public.orders for delete to authenticated
  using (org_id is not null and public.org_member_role(org_id, auth.uid()) in ('owner','admin'));


-- Споры по заказам: открытый спор — максимум один на заказ (частичный unique index).
-- Разрешение — только администратор: favor_client → cancelled, favor_conditer → completed, resume → in_progress.
create table if not exists public.order_disputes (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  opened_by uuid not null references auth.users(id),
  prev_status text not null,
  category text not null default 'other' check (category in ('quality','timing','amount','communication','other')),
  reason text not null check (length(reason) between 10 and 2000),
  status text not null default 'open' check (status in ('open','resolved','rejected')),
  resolution text,
  resolved_by uuid references auth.users(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Один открытый спор на заказ
create unique index if not exists order_disputes_one_open_per_order
  on public.order_disputes (order_id) where status = 'open';

alter table public.order_disputes enable row level security;
drop policy if exists rls_service_role_all on public.order_disputes;
create policy rls_service_role_all on public.order_disputes for all to service_role using (true) with check (true);

-- Стороны заказа видят спор (прямой доступ authenticated — для будущего PostgREST-контура)
drop policy if exists rls_disputes_party on public.order_disputes;
create policy rls_disputes_party on public.order_disputes for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_disputes.order_id and (o.client_id = auth.uid() or o.conditer_id = auth.uid())));

grant select, insert, update on public.order_disputes to authenticated;

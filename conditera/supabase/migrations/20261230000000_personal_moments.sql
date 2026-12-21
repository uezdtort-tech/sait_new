-- Personal Moments: планировщик подготовки к событиям (не календарь).
-- Переход к заказу — явный: item со ссылкой на товар каталога или уже созданный заказ.
create table if not exists public.event_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(title) between 1 and 120),
  event_date date,
  guests int check (guests between 1 and 500),
  notes text,
  status text not null default 'planning' check (status in ('planning','completed','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.event_plan_items (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.event_plans(id) on delete cascade,
  kind text not null check (kind in ('task','product','order')),
  title text not null check (length(title) between 1 and 160),
  done boolean not null default false,
  catalog_product_id uuid references public.products(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  due_at timestamptz,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists event_plans_user_idx on public.event_plans (user_id, status);
create index if not exists event_plan_items_plan_idx on public.event_plan_items (plan_id, sort);

alter table public.event_plans enable row level security;
alter table public.event_plan_items enable row level security;

drop policy if exists rls_service_role_all on public.event_plans;
create policy rls_service_role_all on public.event_plans for all to service_role using (true) with check (true);
drop policy if exists rls_plans_own on public.event_plans;
create policy rls_plans_own on public.event_plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists rls_service_role_all on public.event_plan_items;
create policy rls_service_role_all on public.event_plan_items for all to service_role using (true) with check (true);
drop policy if exists rls_plan_items_own on public.event_plan_items;
create policy rls_plan_items_own on public.event_plan_items for all to authenticated
  using (exists (select 1 from public.event_plans p where p.id = event_plan_items.plan_id and p.user_id = auth.uid()))
  with check (exists (select 1 from public.event_plans p where p.id = event_plan_items.plan_id and p.user_id = auth.uid()));

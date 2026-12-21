-- Расширение экосистемы: обслуживание по заказу (service-треды чата) и эко-события заказа.
-- 1) Чат-тред получает kind и связь с заказом: обращение по заказу переиспользует
--    существующую механику чата, а не создаёт параллельную систему сообщений.
alter table public.chat_threads add column if not exists kind text not null default 'support';
alter table public.chat_threads add column if not exists order_id uuid references public.orders(id) on delete set null;

do $$ begin
  alter table public.chat_threads drop constraint if exists chat_threads_kind_chk;
  alter table public.chat_threads add constraint chat_threads_kind_chk check (kind in ('support','service'));
exception when duplicate_object then null; end $$;

create index if not exists chat_threads_service_order_idx on public.chat_threads (order_id) where kind = 'service';

-- 2) Эко-события заказа: журнал фактов обращения с упаковкой/тарой/отходами.
create table if not exists public.eco_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  actor_id uuid not null references auth.users(id),
  kind text not null check (kind in ('packaging_return','reusable_container_return','waste_sorted','recycling_requested')),
  item_title text not null default 'Упаковка заказа' check (length(item_title) between 1 and 160),
  note text,
  created_at timestamptz not null default now()
);

create index if not exists eco_events_order_idx on public.eco_events (order_id, created_at);

alter table public.eco_events enable row level security;
drop policy if exists rls_service_role_all on public.eco_events;
create policy rls_service_role_all on public.eco_events for all to service_role using (true) with check (true);

-- Стороны заказа видят и фиксируют эко-события
drop policy if exists rls_eco_party on public.eco_events;
create policy rls_eco_party on public.eco_events for select to authenticated
  using (exists (select 1 from public.orders o where o.id = eco_events.order_id and (o.client_id = auth.uid() or o.conditer_id = auth.uid())));
drop policy if exists rls_eco_party_insert on public.eco_events;
create policy rls_eco_party_insert on public.eco_events for insert to authenticated
  with check (exists (select 1 from public.orders o where o.id = eco_events.order_id and (o.client_id = auth.uid() or o.conditer_id = auth.uid())));

grant select, insert on public.eco_events to authenticated;

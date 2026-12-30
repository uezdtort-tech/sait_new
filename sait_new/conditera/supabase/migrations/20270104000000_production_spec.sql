-- Производственная спецификация: сквозной процесс «конструктор → рецептуры → предложение
-- кондитера → согласование покупателем → заказ → производственная спецификация → рабочее
-- место кондитера». Разделение сущностей:
--   конфигурация изделия   = cake_projects (существующая таблица);
--   коммерческая цена      = cake_offers.price_minor / orders.total_minor (существующие);
--   технологическая карта  = cake_offer_specs (расчёт ингредиентов и этапов по рецептурам);
--   производственная инструкция = order_production_stages (отметки выполнения) на базе
--                                 orders.production_spec (неизменяемый снимок согласованного).
-- Изменения после согласования — отдельное согласование (order_spec_revisions), исходный
-- снимок не перезаписывается.

-- 1) Технологическая карта предложения (1:1 с cake_offers, неизменяема после создания).
--    recipes: [{recipe_id, title, output_g, target_g, factor}] — привязка производственных
--    карт и параметров пересчёта; tech: {ingredients[], stages[], allergens[], warnings[]}.
create table if not exists public.cake_offer_specs (
  id              uuid primary key default gen_random_uuid(),
  offer_id        uuid not null unique references public.cake_offers(id) on delete cascade,
  final_weight_g  integer check (final_weight_g between 100 and 50000),
  recipes         jsonb not null default '[]'::jsonb,
  tech            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);
comment on table public.cake_offer_specs is 'Технологическая карта предложения кондитера (1:1, immutable): расчёт ингредиентов по производственным картам под целевую массу изделия';

-- Неизменность технологической карты задним числом (дополняет cake_offers_immutable).
create or replace function public.cake_offer_specs_immutable() returns trigger as $$
begin
  if new.offer_id is distinct from old.offer_id
     or new.recipes::text is distinct from old.recipes::text
     or new.tech::text is distinct from old.tech::text
     or new.final_weight_g is distinct from old.final_weight_g then
    raise exception 'Технологическая карта предложения неизменяема — отправьте новое предложение';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists cake_offer_specs_immutable_trg on public.cake_offer_specs;
create trigger cake_offer_specs_immutable_trg before update on public.cake_offer_specs
  for each row execute function public.cake_offer_specs_immutable();

-- 2) Неизменяемый снимок производственной спецификации в заказе. Записывается ОДИН раз
--    при превращении принятого предложения в заказ; далее не перезаписывается — правки
--    только через order_spec_revisions (отдельное согласование сторон).
alter table public.orders add column if not exists production_spec jsonb not null default '{}'::jsonb;
comment on column public.orders.production_spec is 'Неизменяемый снимок согласованной конфигурации, коммерческих условий и технологической карты: {project, commercial, tech, fixed_at}. Правки — только order_spec_revisions';

create or replace function public.orders_production_spec_guard() returns trigger as $$
begin
  if new.production_spec::text is distinct from old.production_spec::text then
    -- первая запись снимка разрешена (было пусто), повторная перезапись — нет
    if old.production_spec::text <> '{}'::text then
      raise exception 'Снимок производственной спецификации неизменяем — изменения оформляются согласованиями (order_spec_revisions)';
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists orders_production_spec_guard_trg on public.orders;
create trigger orders_production_spec_guard_trg before update on public.orders
  for each row execute function public.orders_production_spec_guard();

-- 3) Производственная инструкция: технологические этапы заказа и отметки выполнения.
--    rev = 0 — этапы исходного снимка; rev N — этапы из принятого изменения N.
create table if not exists public.order_production_stages (
  id            uuid primary key default gen_random_uuid(),
  order_id      uuid not null references public.orders(id) on delete cascade,
  rev           integer not null default 0,
  n             integer not null check (n between 1 and 100),
  title         text not null,
  minutes       integer,
  recipe_title  text,
  source        text not null default 'spec' check (source in ('spec', 'manual', 'revision')),
  done_at       timestamptz,
  done_by       uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  unique (order_id, rev, n)
);
create index if not exists order_production_stages_order_idx on public.order_production_stages(order_id, rev, n);
comment on table public.order_production_stages is 'Технологические этапы заказа и отметки выполнения (кто и когда отметил этап)';

-- 4) Изменения после согласования: отдельное согласование, не перезапись исходных условий.
--    kind: 'composition' — состав/вес/рецептуры; 'price' — коммерческая цена.
--    changes — предложенные правки; full_tech — пересчитанная технология (для composition).
create table if not exists public.order_spec_revisions (
  id           uuid primary key default gen_random_uuid(),
  order_id     uuid not null references public.orders(id) on delete cascade,
  rev          integer not null,
  proposed_by  uuid not null references public.profiles(id),
  proposed_by_role text not null check (proposed_by_role in ('client', 'conditer')),
  kind         text not null check (kind in ('composition', 'price')),
  reason       text not null,
  changes      jsonb not null default '{}'::jsonb,
  full_tech    jsonb,
  status       text not null default 'proposed' check (status in ('proposed', 'accepted', 'declined', 'cancelled')),
  decided_by   uuid references public.profiles(id),
  decided_at   timestamptz,
  created_at   timestamptz not null default now(),
  unique (order_id, rev)
);
create index if not exists order_spec_revisions_order_idx on public.order_spec_revisions(order_id, rev);
comment on table public.order_spec_revisions is 'Изменения производственной спецификации после согласования: предложение одной стороны + решение другой; исходный снимок orders.production_spec не перезаписывается';

-- 5) Доступ (RLS), зеркально существующим таблицам конструктора: стороны заказа
--    (покупатель, кондитер) и участники организации-продавца с orders_view.
alter table public.cake_offer_specs enable row level security;
alter table public.order_production_stages enable row level security;
alter table public.order_spec_revisions enable row level security;

drop policy if exists rls_cake_offer_specs_parties on public.cake_offer_specs;
create policy rls_cake_offer_specs_parties on public.cake_offer_specs for select
  using (
    exists (select 1 from public.cake_offers o
            join public.cake_projects p on p.id = o.project_id
            where o.id = cake_offer_specs.offer_id
              and (p.user_id = auth.uid() or o.conditer_id = auth.uid()))
  );

drop policy if exists rls_order_production_stages_parties on public.order_production_stages;
create policy rls_order_production_stages_parties on public.order_production_stages for select
  using (
    exists (select 1 from public.orders o
            where o.id = order_production_stages.order_id
              and (o.client_id = auth.uid()
                   or o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

drop policy if exists rls_order_spec_revisions_parties on public.order_spec_revisions;
create policy rls_order_spec_revisions_parties on public.order_spec_revisions for select
  using (
    exists (select 1 from public.orders o
            where o.id = order_spec_revisions.order_id
              and (o.client_id = auth.uid()
                   or o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

-- Серверный контур приложения (conditera_app входит в service_role): записи/чтение
-- через API разрешены политикой rls_service_role_all (как у orders/cake_projects);
-- разграничение сторон проверяет серверный код маршрутов (§9 конституции).
do $$
declare t text;
begin
  foreach t in array array['cake_offer_specs', 'order_production_stages', 'order_spec_revisions'] loop
    execute format('drop policy if exists rls_service_role_all on public.%I', t);
    execute format('create policy rls_service_role_all on public.%I for all to service_role using (true) with check (true)', t);
  end loop;
end $$;

-- 6) Явные выдачи контуру приложения (идемпотентно; после restore повторяет db-fix-acl).
grant select, insert, update, delete on public.cake_offer_specs, public.order_production_stages, public.order_spec_revisions to conditera_app;
grant update (production_spec) on public.orders to conditera_app;

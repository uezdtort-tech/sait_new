-- Производственная экономика, складской учёт и управление исполнением заказов.
-- Развивает предыдущий этап (20270104000000_production_spec): конструктор → рецептуры →
-- предложение → заказ → производственная спецификация → рабочее место кондитера.
-- Новые контуры (ТЗ «Следующий этап»):
--   §3  единая номенклатура ингредиентов (ingredients) с ценами и историей цен;
--   §4  связь рецептур с номенклатурой (recipe_ingredient_map), подтверждённый выход партии;
--   §5  снапшоты расчёта себестоимости (order_cost_plans) — согласованную цену не трогают;
--   §6  склад: журнал операций (warehouse_ops) + остатки (ingredient_stock), резервы,
--       атомарность/идемпотентность на уровне БД;
--   §7  потребность в закупке — рассчитывается сервером из спецификаций и остатков;
--   §8  производственный план (orders.production_date, назначение исполнителей — существующее);
--   §9  фактическое исполнение: расход по этапам, отклонения, фото, история (production_stage_log);
--   §10 управляемые замены ингредиентов с серверной проверкой аллергенов (order_substitutions);
--   §11 контроль готовности и фиксация передачи изделия (order_handovers).
-- Принцип честности данных: ни выход партии, ни нормы потерь, ни плотности, ни цены платформа
-- не придумывает — незаполненное видно кондитеру как «нет данных».

-- ============ 1. Поставщики (§3, §7) ============
-- Скоуп владения: организация (org_id) ИЛИ частный кондитер (owner_user_id) — ровно один.
create table if not exists public.suppliers (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid references public.organizations(id) on delete cascade,
  owner_user_id uuid references public.profiles(id) on delete cascade,
  name          text not null,
  contact       text,
  comment       text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  constraint suppliers_scope_check check (
    ((org_id is not null)::int + (owner_user_id is not null)::int = 1)
  )
);
create index if not exists suppliers_org_idx on public.suppliers(org_id) where org_id is not null;
create index if not exists suppliers_user_idx on public.suppliers(owner_user_id) where owner_user_id is not null;
comment on table public.suppliers is 'Поставщики ингредиентов мастерской (организация или частный кондитер)';

-- ============ 2. Единая номенклатура ингредиентов (§3) ============
-- Ингредиент — номенклатурная позиция (НЕ закупка и НЕ складская партия: закупки —
-- warehouse_ops op='purchase', партии — batch_no в журнале). Базовые единицы: г / мл / шт.
-- Пересчёт массы в объём не выполняется (нет подтверждённой плотности): единицы разных
-- групп несмешиваемы. Одна номенклатурная позиция на (имя, базовая единица, скоуп) —
-- различия написания/единиц не создают дублей (уникальность ниже).
create table if not exists public.ingredients (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (btrim(name) <> ''),
  name_lower      text generated always as (lower(btrim(name))) stored,
  category        text not null default 'общее',
  base_unit       text not null check (base_unit in ('г','мл','шт')),
  purchase_unit   text not null default 'кг' check (purchase_unit in ('кг','г','л','мл','шт','упак')),
  purchase_factor numeric(14,3) not null default 1000 check (purchase_factor > 0), -- базовых единиц в 1 закупочной единице
  storage         text,
  shelf_life_days integer check (shelf_life_days is null or shelf_life_days > 0),
  allergens       text[] not null default '{}',
  substitution_group text,               -- ингредиенты одной группы — кандидаты на замену
  supplier_id     uuid references public.suppliers(id) on delete set null,
  price_minor     bigint check (price_minor is null or price_minor >= 0),  -- закупочная цена за закупочную единицу
  price_at        timestamptz,                                              -- дата актуальности цены
  scope           text not null default 'global' check (scope in ('global','user','org')),
  org_id          uuid references public.organizations(id) on delete cascade,
  owner_user_id   uuid references public.profiles(id) on delete cascade,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint ingredients_scope_valid_check check (
    (scope = 'global' and org_id is null and owner_user_id is null)
    or (scope = 'user' and org_id is null and owner_user_id is not null)
    or (scope = 'org' and org_id is not null and owner_user_id is null)
  ),
  constraint ingredients_unit_group_check check (
    (base_unit = 'г' and purchase_unit in ('кг','г'))
    or (base_unit = 'мл' and purchase_unit in ('л','мл'))
    or (base_unit = 'шт' and purchase_unit in ('шт','упак'))
  )
  -- одна позиция на имя+единицу в пределах скоупа: «Сахар, 200 г» и «сахар» — одна позиция
)
;
create unique index if not exists ingredients_unique_name_idx
  on public.ingredients(name_lower, base_unit, coalesce(org_id::text,''), coalesce(owner_user_id::text,''));
create index if not exists ingredients_scope_idx on public.ingredients(scope, org_id, owner_user_id);
create index if not exists ingredients_name_idx on public.ingredients(name_lower);
comment on table public.ingredients is 'Единая номенклатура ингредиентов: глобальные позиции + скоуп организации/частного кондитера; закупки и партии — отдельные сущности склада';

-- История закупочных цен (§5): цена текущая — в ingredients.price_minor, изменения — журнал.
create table if not exists public.ingredient_prices (
  id              uuid primary key default gen_random_uuid(),
  ingredient_id   uuid not null references public.ingredients(id) on delete cascade,
  price_minor     bigint not null check (price_minor >= 0),
  purchase_unit   text not null check (purchase_unit in ('кг','г','л','мл','шт','упак')),
  purchase_factor numeric(14,3) not null check (purchase_factor > 0),
  source          text,   -- откуда цена: накладная, ручной ввод
  doc_no          text,
  effective_from  timestamptz not null default now(),
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now()
);
create index if not exists ingredient_prices_ing_idx on public.ingredient_prices(ingredient_id, effective_from desc);
comment on table public.ingredient_prices is 'История закупочных цен ингредиента (дата актуальности обязательна)';

-- ============ 3. Связь рецептур с номенклатурой (§4) ============
-- Рецептуры остаются как есть (recipes.ingredients — подтверждённый текст производственной
-- карты). Карта связывает каждую строку рецептуры с номенклатурой и нормализованным
-- количеством; несопоставимые строки остаются видимыми (ingredient_id is null) —
-- платформа не подставляет «приблизительные» позиции.
create table if not exists public.recipe_ingredient_map (
  id            uuid primary key default gen_random_uuid(),
  recipe_id     uuid not null references public.recipes(id) on delete cascade,
  line_no       integer not null check (line_no between 1 and 200),
  raw_name      text not null,
  raw_amount    text not null default '',
  ingredient_id uuid references public.ingredients(id) on delete set null,
  qty           numeric(14,3),  -- нормализованное количество в base_unit (null — не распознано: «по вкусу», ложки)
  unit          text,           -- 'г' | 'мл' | 'шт' (null — не свести к базовой единице без плотности)
  is_mappable   boolean not null default false, -- можно вести по складу: позиция + qty + базовая единица
  mapped_by     uuid references public.profiles(id),
  updated_at    timestamptz not null default now(),
  unique (recipe_id, line_no)
);
create index if not exists recipe_ingredient_map_ing_idx on public.recipe_ingredient_map(ingredient_id);
comment on table public.recipe_ingredient_map is 'Связь строк производственных карт с единой номенклатурой; неполные строки остаются видимыми кондитеру';

-- Подтверждённый автором выход партии (§4: платформа не придумывает выход — только автор).
alter table public.recipes add column if not exists output_g integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'recipes_output_g_check') then
    alter table public.recipes add constraint recipes_output_g_check check (output_g is null or output_g between 50 and 20000);
  end if;
end $$;
comment on column public.recipes.output_g is 'Выход готовой партии (г) — подтверждает автор рецептуры; null = выход не подтверждён';

-- ============ 4. Склад: журнал операций + остатки (§6) ============
-- Остатки НЕ редактируются произвольно: физический остаток = свёртка журнала,
-- поддерживается триггером на вставку операции. Все операции атомарны (транзакция API)
-- и идемпотентны (уникальный idempotency_key).
create table if not exists public.warehouse_ops (
  id               uuid primary key default gen_random_uuid(),
  owner_scope      text not null check (owner_scope in ('user','org')),
  owner_user_id    uuid references public.profiles(id) on delete cascade,
  org_id           uuid references public.organizations(id) on delete cascade,
  ingredient_id    uuid not null references public.ingredients(id) on delete restrict,
  op               text not null check (op in
                     ('receipt','purchase','writeoff','writeoff_reserved','reserve','unreserve','transfer_in','transfer_out','adjustment')),
  qty_base         numeric(14,3) not null check (op = 'adjustment' or qty_base > 0), -- adjustment: со знаком (+/−)
  batch_no         text,        -- партия (если ведётся)
  expires_at       date,        -- срок годности партии (если применимо)
  reason           text,        -- причина корректировки/списания/замены
  order_id         uuid references public.orders(id) on delete set null,
  reservation_id   uuid,
  stage_id         uuid,
  unit_price_minor bigint check (unit_price_minor is null or unit_price_minor >= 0), -- цена закупки на момент операции
  supplier_id      uuid references public.suppliers(id) on delete set null,
  doc_no           text,
  idempotency_key  text not null,
  actor_id         uuid not null references public.profiles(id),
  note             text,
  created_at       timestamptz not null default now(),
  constraint warehouse_ops_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  ),
  constraint warehouse_ops_adjustment_reason_check check (op <> 'adjustment' or (reason is not null and btrim(reason) <> '')),
  unique (idempotency_key)
);
create index if not exists warehouse_ops_owner_idx on public.warehouse_ops(owner_scope, coalesce(org_id::text, owner_user_id::text), created_at desc);
create index if not exists warehouse_ops_ing_idx on public.warehouse_ops(ingredient_id, created_at desc);
create index if not exists warehouse_ops_order_idx on public.warehouse_ops(order_id);
comment on table public.warehouse_ops is 'Журнал складских операций (append-only, идемпотентный): поступление, закупка, списание, резерв, корректировка, перемещение';

create table if not exists public.ingredient_stock (
  id            uuid primary key default gen_random_uuid(),
  owner_scope   text not null check (owner_scope in ('user','org')),
  owner_user_id uuid references public.profiles(id) on delete cascade,
  org_id        uuid references public.organizations(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  physical_base numeric(14,3) not null default 0 check (physical_base >= 0),
  reserved_base numeric(14,3) not null default 0 check (reserved_base >= 0),
  updated_at    timestamptz not null default now(),
  constraint ingredient_stock_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  )
)
;
create unique index if not exists ingredient_stock_owner_uq
  on public.ingredient_stock(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), ingredient_id);
comment on table public.ingredient_stock is 'Остатки по журналу: физический остаток и зарезервировано; доступный остаток = physical_base - reserved_base';

-- Триггер журнала: единственная точка изменения остатков. Блокировка строки остатка
-- UPDATE'ом сериализует конкурентные операции одного ингредиента (защита от одновременного
-- списания одного остатка несколькими заказами и от повторной обработки).
create or replace function public.warehouse_ops_apply() returns trigger as $$
declare
  phys numeric(14,3);
  resv numeric(14,3);
  delta numeric(14,3);
  stock_row uuid;
begin
  if new.owner_scope = 'org' then
    insert into public.ingredient_stock(owner_scope, org_id, ingredient_id)
    values ('org', new.org_id, new.ingredient_id)
    on conflict (owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), ingredient_id) do nothing;
    select id, physical_base, reserved_base into stock_row, phys, resv
      from public.ingredient_stock
      where owner_scope='org' and org_id = new.org_id and ingredient_id = new.ingredient_id
      for update;
  else
    insert into public.ingredient_stock(owner_scope, owner_user_id, ingredient_id)
    values ('user', new.owner_user_id, new.ingredient_id)
    on conflict (owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), ingredient_id) do nothing;
    select id, physical_base, reserved_base into stock_row, phys, resv
      from public.ingredient_stock
      where owner_scope='user' and owner_user_id = new.owner_user_id and ingredient_id = new.ingredient_id
      for update;
  end if;

  if stock_row is null then
    raise exception 'Остаток ингредиента % не найден после upsert', new.ingredient_id;
  end if;

  delta := case
    when new.op in ('receipt','purchase','transfer_in') then new.qty_base
    when new.op = 'adjustment' then new.qty_base   -- со знаком
    when new.op in ('writeoff','transfer_out') then -new.qty_base
    when new.op = 'writeoff_reserved' then -new.qty_base
    else 0
  end;

  if new.op in ('writeoff','transfer_out') then
    -- списание из незарезервированного остатка: доступный (phys - resv) не должен уйти в минус
    if phys - resv - new.qty_base < 0 then
      raise exception 'Недостаточно доступного остатка ингредиента %: доступно %, требуется %',
        new.ingredient_id, phys - resv, new.qty_base using errcode = '23514';
    end if;
  elsif new.op = 'reserve' then
    if phys - resv - new.qty_base < 0 then
      raise exception 'Недостаточно свободного остатка для резерва ингредиента %: доступно %, требуется %',
        new.ingredient_id, phys - resv, new.qty_base using errcode = '23514';
    end if;
  elsif new.op = 'writeoff_reserved' then
    if resv - new.qty_base < 0 then
      raise exception 'Списание превышает резерв ингредиента %: зарезервировано %, требуется %',
        new.ingredient_id, resv, new.qty_base using errcode = '23514';
    end if;
  elsif new.op = 'unreserve' then
    if resv - new.qty_base < 0 then
      raise exception 'Освобождение превышает резерв ингредиента %', new.ingredient_id using errcode = '23514';
    end if;
  end if;

  update public.ingredient_stock
    set physical_base = case when new.op in ('reserve','unreserve') then physical_base
                             else physical_base + delta end,
        reserved_base = case when new.op = 'reserve' then reserved_base + new.qty_base
                             when new.op = 'unreserve' then reserved_base - new.qty_base
                             when new.op = 'writeoff_reserved' then reserved_base - new.qty_base
                             else reserved_base end,
        updated_at = now()
    where id = stock_row;
  return new;
end;
$$ language plpgsql;

drop trigger if exists warehouse_ops_apply_trg on public.warehouse_ops;
create trigger warehouse_ops_apply_trg before insert on public.warehouse_ops
  for each row execute function public.warehouse_ops_apply();

-- Резервы под заказ (§6): повторный запрос с тем же idempotency_key не создаёт дубль;
-- активный резерв ингредиента по заказу — ровно один (частичный partial unique index).
create table if not exists public.order_reservations (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders(id) on delete cascade,
  ingredient_id  uuid not null references public.ingredients(id) on delete restrict,
  owner_scope    text not null check (owner_scope in ('user','org')),
  org_id         uuid references public.organizations(id) on delete cascade,
  owner_user_id  uuid references public.profiles(id) on delete cascade,
  qty_base       numeric(14,3) not null check (qty_base > 0),
  consumed_base  numeric(14,3) not null default 0 check (consumed_base >= 0),
  status         text not null default 'active' check (status in ('active','released','consumed')),
  idempotency_key text not null,
  created_by     uuid not null references public.profiles(id),
  created_at     timestamptz not null default now(),
  released_at    timestamptz,
  consumed_at    timestamptz,
  constraint order_reservations_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  ),
  unique (idempotency_key)
);
create unique index if not exists order_reservations_active_uq
  on public.order_reservations(order_id, ingredient_id) where status = 'active';
create index if not exists order_reservations_order_idx on public.order_reservations(order_id, status);
comment on table public.order_reservations is 'Резервирование ингредиентов под заказ; освобождение при отмене; списание по этапам производства';

-- ============ 5. Себестоимость (§5) ============
-- План расчёта — снапшот на момент фиксации; живой расчёт считает GET-маршрут.
-- Согласованную цену покупателя (orders.total_minor / production_spec.commercial) эти записи
-- не изменяют — разделение «расчётная себестоимость / коммерческое предложение / согласованная цена».
create table if not exists public.order_cost_plans (
  id                    uuid primary key default gen_random_uuid(),
  order_id              uuid not null references public.orders(id) on delete cascade,
  rev                   integer not null,
  breakdown             jsonb not null,      -- прозрачный построчный расчёт с объяснением
  materials_minor       bigint not null default 0 check (materials_minor >= 0),
  production_minor      bigint not null default 0 check (production_minor >= 0),
  extras_minor          bigint not null default 0,
  cost_minor            bigint not null default 0 check (cost_minor >= 0),
  margin_minor          bigint not null default 0,
  suggested_price_minor bigint not null default 0 check (suggested_price_minor >= 0),
  agreed_price_minor    bigint not null default 0 check (agreed_price_minor >= 0),
  missing_data          jsonb not null default '[]'::jsonb,
  created_by            uuid not null references public.profiles(id),
  created_at            timestamptz not null default now(),
  unique (order_id, rev)
);
comment on table public.order_cost_plans is 'Снапшоты расчёта себестоимости заказа (материалы + производство + коммерческая часть); согласованную цену не перезаписывают';

-- ============ 6. Фактическое исполнение (§9) ============
-- Расширение существующих производственных этапов: старт/финиш, фактический расход,
-- комментарии, фото этапа, ответственный исполнитель. Исходная спецификация не меняется.
alter table public.order_production_stages
  add column if not exists started_at timestamptz,
  add column if not exists assignee_id uuid references public.profiles(id),
  add column if not exists comment text,
  add column if not exists actual jsonb not null default '[]'::jsonb,   -- [{ingredient_id, name, qty_base, unit, display}]
  add column if not exists photos jsonb not null default '[]'::jsonb;   -- [{url, alt}] — только /api/media/*

-- История исполнения: кто, когда, что, сколько, почему (отклонение от нормы).
create table if not exists public.production_stage_log (
  id         uuid primary key default gen_random_uuid(),
  stage_id   uuid not null references public.order_production_stages(id) on delete cascade,
  order_id   uuid not null references public.orders(id) on delete cascade,
  actor_id   uuid not null references public.profiles(id),
  action     text not null check (action in ('start','complete','update','comment','photo','substitution','assign')),
  payload    jsonb not null default '{}'::jsonb,
  deviation  jsonb,   -- [{ingredient_id, name, planned_base, actual_base, delta_base, unit, ratio}]
  created_at timestamptz not null default now()
);
create index if not exists production_stage_log_stage_idx on public.production_stage_log(stage_id, created_at);
create index if not exists production_stage_log_order_idx on public.production_stage_log(order_id, created_at);
comment on table public.production_stage_log is 'История исполнения этапов производства: действия, фактический расход, отклонения, фото';

-- ============ 7. Замены ингредиентов (§10) ============
-- Замена фиксируется как сущность; аллергенный дельта-набор считает СЕРВЕР по номенклатуре.
-- Если замена добавляет аллергены (или согласованному изделию нельзя менять состав) —
-- требуется решение покупателя; кондитер не может заменить «незаметно».
create table if not exists public.order_substitutions (
  id                 uuid primary key default gen_random_uuid(),
  order_id           uuid not null references public.orders(id) on delete cascade,
  stage_id           uuid references public.order_production_stages(id) on delete set null,
  from_ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  to_ingredient_id   uuid not null references public.ingredients(id) on delete restrict,
  qty_base           numeric(14,3),
  reason             text not null check (btrim(reason) <> ''),
  allergen_delta     text[] not null default '{}',  -- новые аллергены (сервер)
  requires_client    boolean not null default false,
  status             text not null default 'proposed' check (status in ('proposed','approved','declined','applied','cancelled')),
  proposed_by        uuid not null references public.profiles(id),
  decided_by         uuid references public.profiles(id),
  decided_at         timestamptz,
  idempotency_key    text unique,
  created_at         timestamptz not null default now()
);
create index if not exists order_substitutions_order_idx on public.order_substitutions(order_id, status);
comment on table public.order_substitutions is 'Замены ингредиентов в производстве; аллергенные — с обязательным согласованием покупателя (решение сервера)';

-- ============ 8. Производственный план и передача (§8, §11) ============
alter table public.orders add column if not exists production_date date;
create index if not exists orders_production_date_idx on public.orders(production_date);
comment on column public.orders.production_date is 'Плановая дата производства (рабочий календарь мастерской)';

create table if not exists public.order_handovers (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.orders(id) on delete cascade,
  handed_by      uuid not null references public.profiles(id),
  method         text not null check (method in ('pickup','courier','pickup_point')),
  received_name  text,
  note           text,
  photos         jsonb not null default '[]'::jsonb,
  idempotency_key text unique,
  created_at     timestamptz not null default now()
);
comment on table public.order_handovers is 'Фиксация передачи готового изделия покупателю/курьеру кондитером (прямые расчёты без участия платформы)';

-- ============ 9. Доступ (RLS) и выдачи ============
-- Как в 20270104000000: стороны проверяет серверный код маршрутов; RLS для
-- service_role-контура приложения открыт, для authenticated — явные политики сторон.
alter table public.suppliers enable row level security;
alter table public.ingredients enable row level security;
alter table public.ingredient_prices enable row level security;
alter table public.recipe_ingredient_map enable row level security;
alter table public.warehouse_ops enable row level security;
alter table public.ingredient_stock enable row level security;
alter table public.order_reservations enable row level security;
alter table public.order_cost_plans enable row level security;
alter table public.production_stage_log enable row level security;
alter table public.order_substitutions enable row level security;
alter table public.order_handovers enable row level security;

do $$
declare t text;
begin
  foreach t in array array['suppliers','ingredients','ingredient_prices','recipe_ingredient_map',
                           'warehouse_ops','ingredient_stock','order_reservations','order_cost_plans',
                           'production_stage_log','order_substitutions','order_handovers'] loop
    execute format('drop policy if exists rls_service_role_all on public.%I', t);
    execute format('create policy rls_service_role_all on public.%I for all to service_role using (true) with check (true)', t);
  end loop;
end $$;

-- Чтение номенклатуры участниками (глобальные позиции + свои): защищает от прямых клиентских
-- запросов мимо API; записи — только через серверный контур (conditera_app).
drop policy if exists rls_ingredients_read on public.ingredients;
create policy rls_ingredients_read on public.ingredients for select to authenticated
  using (
    scope = 'global'
    or (scope = 'user' and owner_user_id = auth.uid())
    or (scope = 'org' and public.org_member_can(org_id, auth.uid(), 'orders_view'))
  );

drop policy if exists rls_ingredient_prices_read on public.ingredient_prices;
create policy rls_ingredient_prices_read on public.ingredient_prices for select to authenticated
  using (
    exists (select 1 from public.ingredients i
            where i.id = ingredient_prices.ingredient_id
              and ( i.scope = 'global'
                 or (i.scope = 'user' and i.owner_user_id = auth.uid())
                 or (i.scope = 'org' and public.org_member_can(i.org_id, auth.uid(), 'orders_view')) ))
  );

-- Склад/резервы/себестоимость: покупатель не видит внутреннюю экономику продавца.
drop policy if exists rls_warehouse_seller on public.warehouse_ops;
create policy rls_warehouse_seller on public.warehouse_ops for select to authenticated
  using (
    (owner_scope = 'user' and owner_user_id = auth.uid())
    or (owner_scope = 'org' and public.org_member_can(org_id, auth.uid(), 'orders_view'))
  );

drop policy if exists rls_stock_seller on public.ingredient_stock;
create policy rls_stock_seller on public.ingredient_stock for select to authenticated
  using (
    (owner_scope = 'user' and owner_user_id = auth.uid())
    or (owner_scope = 'org' and public.org_member_can(org_id, auth.uid(), 'orders_view'))
  );

drop policy if exists rls_reservations_seller on public.order_reservations;
create policy rls_reservations_seller on public.order_reservations for select to authenticated
  using (
    (owner_scope = 'user' and owner_user_id = auth.uid())
    or (owner_scope = 'org' and public.org_member_can(org_id, auth.uid(), 'orders_view'))
    or exists (select 1 from public.orders o where o.id = order_reservations.order_id and o.client_id = auth.uid())
  );

drop policy if exists rls_cost_plans_seller on public.order_cost_plans;
create policy rls_cost_plans_seller on public.order_cost_plans for select to authenticated
  using (
    exists (select 1 from public.orders o
            where o.id = order_cost_plans.order_id
              and (o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

drop policy if exists rls_stage_log_parties on public.production_stage_log;
create policy rls_stage_log_parties on public.production_stage_log for select to authenticated
  using (
    exists (select 1 from public.orders o
            where o.id = production_stage_log.order_id
              and (o.client_id = auth.uid()
                   or o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

drop policy if exists rls_substitutions_parties on public.order_substitutions;
create policy rls_substitutions_parties on public.order_substitutions for select to authenticated
  using (
    exists (select 1 from public.orders o
            where o.id = order_substitutions.order_id
              and (o.client_id = auth.uid()
                   or o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

drop policy if exists rls_handovers_parties on public.order_handovers;
create policy rls_handovers_parties on public.order_handovers for select to authenticated
  using (
    exists (select 1 from public.orders o
            where o.id = order_handovers.order_id
              and (o.client_id = auth.uid()
                   or o.conditer_id = auth.uid()
                   or (o.org_id is not null and public.org_member_can(o.org_id, auth.uid(), 'orders_view'))))
  );

drop policy if exists rls_recipe_map_read on public.recipe_ingredient_map;
create policy rls_recipe_map_read on public.recipe_ingredient_map for select to authenticated
  using (
    exists (select 1 from public.recipes r
            where r.id = recipe_ingredient_map.recipe_id
              and ( r.is_public
                 or r.conditer_id = auth.uid()
                 or exists (select 1 from public.recipe_purchases rp where rp.recipe_id = r.id and rp.buyer_id = auth.uid()) ))
  );

-- Выдачи контуру приложения (идемпотентно; повторяет db-fix-acl после restore)
grant select, insert, update, delete on public.suppliers, public.ingredients, public.ingredient_prices,
  public.recipe_ingredient_map, public.warehouse_ops, public.ingredient_stock, public.order_reservations,
  public.order_cost_plans, public.production_stage_log, public.order_substitutions, public.order_handovers
  to conditera_app;
grant select, insert, update on public.order_production_stages to conditera_app;
grant update (production_date) on public.orders to conditera_app;
grant update (output_g) on public.recipes to conditera_app;

insert into public.audit_log(action, target_type, target_id)
values ('production_economics.schema_migrate', 'migration', '20270105000000_production_economics');

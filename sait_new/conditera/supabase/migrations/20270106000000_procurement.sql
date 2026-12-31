-- Полноценный закупочный процесс (ТЗ «Следующий этап: закупки, поставщики, партии, склад»):
--   §2  реестр поставщиков (расширение suppliers + контакты + ассортимент + история цен поставщика);
--   §3  заказ поставщику (purchase_orders) с машиной статусов, событиями и позициями;
--   §4  приёмка с расхождениями (purchase_receipts) — атомарное создание складских
--       операций и партий, идемпотентность повторов;
--   §5  партии (ingredient_batches) с FEFO, статусами качества и историей (batch_events);
--   §6  прослеживаемость: warehouse_ops.batch_id связывает списание с партией и этапом;
--   §8  инвентаризация (inventory_sessions) со снапшотом, пересчётом и идемпотентным
--       подтверждением;
--   §10 платежи поставщику — только ручная регистрация без фиктивных подтверждений
--       (purchase_payments).
-- Принципы прежних этапов сохранены: остатки меняет ТОЛЬКО триггер warehouse_ops_apply;
-- скоуп владения (org/owner_user_id); RLS; append-only журналы; decimal/numeric в БД.

-- ============ 1. Расширение поставщиков (§2) ============
alter table public.suppliers
  add column if not exists supplier_type text not null default 'other'
    check (supplier_type in ('legal','individual','market','other')),
  add column if not exists legal_name text,
  add column if not exists inn text,
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists site text,
  add column if not exists delivery_address text,
  add column if not exists delivery_terms text,
  add column if not exists lead_days_min integer check (lead_days_min is null or lead_days_min >= 0),
  add column if not exists lead_days_max integer check (lead_days_max is null or lead_days_max >= 0),
  add column if not exists min_order_minor bigint check (min_order_minor is null or min_order_minor >= 0),
  add column if not exists payment_terms text,
  add column if not exists documents jsonb not null default '[]'::jsonb, -- [{name,url,note}] только /api/media/*
  add column if not exists updated_at timestamptz not null default now();

create index if not exists suppliers_active_idx on public.suppliers(is_active);

-- Контактные лица поставщика
create table if not exists public.supplier_contacts (
  id          uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references public.suppliers(id) on delete cascade,
  name        text not null check (btrim(name) <> ''),
  role        text,
  phone       text,
  email       text,
  note        text,
  created_at  timestamptz not null default now()
);
create index if not exists supplier_contacts_supplier_idx on public.supplier_contacts(supplier_id);
comment on table public.supplier_contacts is 'Контактные лица поставщика (сноскоп от suppliers)';

-- Ассортимент поставщика: несколько поставщиков для одного ингредиента разрешены
-- (уникальность — пара supplier+ingredient); артикул, закупочная единица, минимальная
-- партия, срок поставки, предложенная цена. Предложенная цена — СПРАВОЧНАЯ; фактическая
-- цена фиксируется в приёмке и в ingredient_prices (owner-scope).
create table if not exists public.supplier_items (
  id               uuid primary key default gen_random_uuid(),
  supplier_id      uuid not null references public.suppliers(id) on delete cascade,
  ingredient_id    uuid not null references public.ingredients(id) on delete restrict,
  article          text,                   -- артикул поставщика
  purchase_unit    text not null default 'кг' check (purchase_unit in ('кг','г','л','мл','шт','упак')),
  purchase_factor  numeric(14,3) not null default 1000 check (purchase_factor > 0),
  min_lot_qty      numeric(14,3),          -- минимальная партия в закупочных единицах
  price_minor      bigint check (price_minor is null or price_minor >= 0), -- предложенная цена за закупочную единицу
  lead_days        integer check (lead_days is null or lead_days >= 0),
  is_active        boolean not null default true,
  note             text,
  updated_at       timestamptz not null default now(),
  unique (supplier_id, ingredient_id)
);
create index if not exists supplier_items_ing_idx on public.supplier_items(ingredient_id) where is_active;
comment on table public.supplier_items is 'Ассортимент поставщика: артикулы, единицы, минимальные партии, срок поставки, справочная цена';

-- История предложенных цен поставщика (append-only)
create table if not exists public.supplier_item_prices (
  id               uuid primary key default gen_random_uuid(),
  supplier_item_id uuid not null references public.supplier_items(id) on delete cascade,
  price_minor      bigint not null check (price_minor >= 0),
  effective_from   timestamptz not null default now(),
  note             text,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now()
);
create index if not exists supplier_item_prices_idx on public.supplier_item_prices(supplier_item_id, effective_from desc);
comment on table public.supplier_item_prices is 'История предложенных цен поставщика (append-only)';

-- ============ 2. Заказ поставщику (§3) ============
-- Статусы: draft → prepared → approved → sent → confirmed → (partially_received) → received;
-- cancelled — из любого статуса кроме received. Переходы валидирует триггер в БД;
-- каждое изменение — запись в purchase_order_events (кто, когда, откуда/куда, причина).
create table if not exists public.purchase_orders (
  id                uuid primary key default gen_random_uuid(),
  owner_scope       text not null check (owner_scope in ('user','org')),
  owner_user_id     uuid references public.profiles(id) on delete cascade,
  org_id            uuid references public.organizations(id) on delete cascade,
  number            text not null,                 -- человекочитаемый номер, уникален в скоупе
  supplier_id       uuid not null references public.suppliers(id) on delete restrict,
  status            text not null default 'draft' check (status in
                      ('draft','prepared','approved','sent','confirmed','partially_received','received','cancelled')),
  note              text,
  expected_delivery_date date,                     -- ожидаемая дата поставки (по срокам поставщика или вручную)
  sent_at           timestamptz,
  confirmed_at      timestamptz,
  closed_at         timestamptz,
  created_by        uuid not null references public.profiles(id),
  updated_at        timestamptz not null default now(),
  idempotency_key   text not null unique,
  constraint purchase_orders_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  )
);
create unique index if not exists purchase_orders_number_uq
  on public.purchase_orders(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), number);
create index if not exists purchase_orders_status_idx on public.purchase_orders(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), status);
comment on table public.purchase_orders is 'Закупочные документы поставщику (машина статусов, события, позиции); реальные отправки вне системы — только по явному действию пользователя';

create table if not exists public.purchase_order_items (
  id              uuid primary key default gen_random_uuid(),
  po_id           uuid not null references public.purchase_orders(id) on delete cascade,
  ingredient_id   uuid not null references public.ingredients(id) on delete restrict,
  supplier_item_id uuid references public.supplier_items(id) on delete set null,
  qty_purchase    numeric(14,3) not null check (qty_purchase > 0),   -- количество в закупочной единице
  purchase_unit   text not null check (purchase_unit in ('кг','г','л','мл','шт','упак')),
  purchase_factor numeric(14,3) not null check (purchase_factor > 0), -- базовых единиц в 1 закупочной единице
  qty_base        numeric(14,3) not null check (qty_base > 0),       -- каноническое количество в базовых единицах
  unit_price_minor bigint check (unit_price_minor is null or unit_price_minor >= 0), -- цена за закупочную единицу (снапшот на момент создания)
  line_total_minor bigint check (line_total_minor is null or line_total_minor >= 0), -- qty_purchase * unit_price_minor
  note            text,
  unique (po_id, ingredient_id)
);
create index if not exists purchase_order_items_po_idx on public.purchase_order_items(po_id);
comment on table public.purchase_order_items is 'Позиции заказа поставщику (редактируются только в черновике)';

create table if not exists public.purchase_order_events (
  id          uuid primary key default gen_random_uuid(),
  po_id       uuid not null references public.purchase_orders(id) on delete cascade,
  actor_id    uuid not null references public.profiles(id),
  action      text not null check (action in
                ('create','update','status_change','send','confirm','note','item_update','cancel')),
  from_status text,
  to_status   text,
  reason      text,
  payload     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists purchase_order_events_po_idx on public.purchase_order_events(po_id, created_at);
comment on table public.purchase_order_events is 'История закупочного документа: автор, дата, переход статуса, причина';

-- Машина статусов в БД: единственный владелец допустимых переходов (дублируется в lib/procurement.ts)
create or replace function public.purchase_order_transition_allowed(cur text, nxt text) returns boolean as $$
  select exists (
    select 1 from (values
      ('draft','prepared'), ('draft','cancelled'),
      ('prepared','approved'), ('prepared','cancelled'),
      ('approved','sent'), ('approved','cancelled'),
      ('sent','confirmed'), ('sent','partially_received'), ('sent','received'), ('sent','cancelled'),
      ('confirmed','partially_received'), ('confirmed','received'), ('confirmed','cancelled'),
      ('partially_received','received'), ('partially_received','cancelled')
    ) as allowed(cur, nxt)
    where allowed.cur = purchase_order_transition_allowed.cur
      and allowed.nxt = purchase_order_transition_allowed.nxt
  )
$$ language sql stable;

-- Триггер: валидация переходов + фиксация временных меток
create or replace function public.purchase_orders_guard() returns trigger as $$
begin
  if new.status <> old.status then
    if not public.purchase_order_transition_allowed(old.status, new.status) then
      raise exception 'Недопустимый переход статуса закупки: % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'sent' and new.sent_at is null then new.sent_at := now(); end if;
    if new.status = 'confirmed' and new.confirmed_at is null then new.confirmed_at := now(); end if;
    if new.status in ('received','cancelled') and new.closed_at is null then new.closed_at := now(); end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists purchase_orders_guard_trg on public.purchase_orders;
create trigger purchase_orders_guard_trg before update on public.purchase_orders
  for each row execute function public.purchase_orders_guard();

-- Позиции редактируются только в черновике (иначе «согласованный» документ меняется незаметно)
create or replace function public.purchase_order_items_guard() returns trigger as $$
declare po_status text;
begin
  select status into po_status from public.purchase_orders where id = coalesce(new.po_id, old.po_id);
  if po_status is distinct from 'draft' then
    raise exception 'Позиции заказа поставщику редактируются только в статусе «черновик» (текущий: %)', po_status using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$ language plpgsql;

drop trigger if exists purchase_order_items_guard_trg on public.purchase_order_items;
create trigger purchase_order_items_guard_trg before insert or update or delete on public.purchase_order_items
  for each row execute function public.purchase_order_items_guard();

-- ============ 3. Партии (§5) — до приёмки, на неё ссылаются ============
-- Партия — конкретная закупка конкретного ингредиента от поставщика с ценой, сроком
-- годности и статусом качества. remaining_base — остаток партии (следствие складских
-- операций, не ручное поле). Просроченные/заблокированные/карантин не попадают в доступный расход.
create table if not exists public.ingredient_batches (
  id              uuid primary key default gen_random_uuid(),
  owner_scope     text not null check (owner_scope in ('user','org')),
  owner_user_id   uuid references public.profiles(id) on delete cascade,
  org_id          uuid references public.organizations(id) on delete cascade,
  ingredient_id   uuid not null references public.ingredients(id) on delete restrict,
  supplier_id     uuid references public.suppliers(id) on delete set null,
  batch_no        text not null,                      -- уникальная идентификация партии в скоупе
  qty_base        numeric(14,3) not null check (qty_base > 0),        -- принятое количество
  remaining_base  numeric(14,3) not null default 0 check (remaining_base >= 0), -- остаток партии (списание — только через журнал)
  unit_price_minor bigint check (unit_price_minor is null or unit_price_minor >= 0), -- фактическая закупочная цена за закупочную единицу
  purchase_unit   text check (purchase_unit is null or purchase_unit in ('кг','г','л','мл','шт','упак')),
  purchase_factor numeric(14,3) check (purchase_factor is null or purchase_factor > 0),
  expires_at      date,                               -- срок годности (если ведётся)
  storage         text,                               -- условия хранения
  status          text not null default 'available' check (status in
                    ('pending_check','available','reserved','quarantine','blocked','depleted','written_off','expired')),
  po_id           uuid references public.purchase_orders(id) on delete set null,
  receipt_id      uuid,                               -- ссылка на приёмку (FK ниже, после создания таблицы)
  doc_no          text,                               -- накладная/документ происхождения
  quality_note    text,
  created_by      uuid not null references public.profiles(id),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint ingredient_batches_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  )
);
create unique index if not exists ingredient_batches_uq
  on public.ingredient_batches(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), ingredient_id, batch_no);
create index if not exists ingredient_batches_fefo_idx
  on public.ingredient_batches(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), ingredient_id, expires_at asc nulls last)
  where status = 'available';
create index if not exists ingredient_batches_ing_idx on public.ingredient_batches(ingredient_id, status);
comment on table public.ingredient_batches is 'Складские партии: происхождение, цена, срок годности, статус качества; FEFO — ближайший срок годности первым';

-- История действий с партией (кто, когда, что, сколько, почему)
create table if not exists public.batch_events (
  id         uuid primary key default gen_random_uuid(),
  batch_id   uuid not null references public.ingredient_batches(id) on delete cascade,
  actor_id   uuid not null references public.profiles(id),
  action     text not null check (action in
               ('receive','approve','quarantine','block','unblock','writeoff','partial_writeoff','expire_mark','deplete','note')),
  reason     text,
  qty_base   numeric(14,3),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists batch_events_batch_idx on public.batch_events(batch_id, created_at);
comment on table public.batch_events is 'История действий с партией: блокировка, карантин, списание с причиной, ответственный';

-- Связь списания с партией (§6): warehouse_ops.batch_id — точная прослеживаемость
alter table public.warehouse_ops add column if not exists batch_id uuid references public.ingredient_batches(id) on delete set null;
create index if not exists warehouse_ops_batch_idx on public.warehouse_ops(batch_id) where batch_id is not null;

-- Триггер партий: списание по партии уменьшает remaining_base (единственная точка правды — журнал;
-- отрицательный остаток партии невозможен — CHECK remaining_base >= 0 откатывает транзакцию).
create or replace function public.warehouse_ops_batch_apply() returns trigger as $$
begin
  if new.batch_id is null then return new; end if;
  if new.op in ('writeoff','writeoff_reserved','transfer_out') then
    update public.ingredient_batches
      set remaining_base = remaining_base - new.qty_base,
          status = case when remaining_base - new.qty_base <= 0 then 'depleted' else status end,
          updated_at = now()
      where id = new.batch_id;
    if not found then
      raise exception 'Партия % не найдена для списания', new.batch_id using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists warehouse_ops_batch_apply_trg on public.warehouse_ops;
create trigger warehouse_ops_batch_apply_trg before insert on public.warehouse_ops
  for each row execute function public.warehouse_ops_batch_apply();

-- ============ 4. Приёмка (§4) ============
-- Приёмка — отдельная операция: фактическое количество/цена/партия/срок годности,
-- расхождения (недопоставка, пересортица, брак, просрочка, расхождение цены, отказ).
-- Публикация приёмки атомарна: заголовок + строки + складские операции + партии в одной
-- транзакции; idempotency_key исключает двойное поступление при повторе запроса.
create table if not exists public.purchase_receipts (
  id             uuid primary key default gen_random_uuid(),
  owner_scope    text not null check (owner_scope in ('user','org')),
  owner_user_id  uuid references public.profiles(id) on delete cascade,
  org_id         uuid references public.organizations(id) on delete cascade,
  po_id          uuid references public.purchase_orders(id) on delete set null, -- null — приёмка без закупочного документа
  supplier_id    uuid not null references public.suppliers(id) on delete restrict,
  doc_no         text,                     -- номер накладной
  doc_date       date,                     -- дата документа
  note           text,
  photos         jsonb not null default '[]'::jsonb,  -- [{url,alt}] только /api/media/*
  has_discrepancy boolean not null default false,
  received_by    uuid not null references public.profiles(id),
  created_at     timestamptz not null default now(),
  idempotency_key text not null unique,
  constraint purchase_receipts_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  )
);
create index if not exists purchase_receipts_po_idx on public.purchase_receipts(po_id);
create index if not exists purchase_receipts_owner_idx on public.purchase_receipts(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), created_at desc);
comment on table public.purchase_receipts is 'Приёмка поставки: фактические количества и цены, расхождения; атомарно создаёт складские операции и партии';

create table if not exists public.purchase_receipt_lines (
  id                uuid primary key default gen_random_uuid(),
  receipt_id        uuid not null references public.purchase_receipts(id) on delete cascade,
  po_item_id        uuid references public.purchase_order_items(id) on delete set null,
  ingredient_id     uuid not null references public.ingredients(id) on delete restrict,
  qty_expected_base numeric(14,3) not null default 0 check (qty_expected_base >= 0), -- по документу (0 — внеплановая позиция)
  qty_accepted_base numeric(14,3) not null check (qty_accepted_base >= 0),           -- принято фактически
  qty_rejected_base numeric(14,3) not null default 0 check (qty_rejected_base >= 0), -- отклонено (брак/просрочка/пересортица)
  reject_kind       text not null default 'none' check (reject_kind in
                      ('none','shortage','wrong_item','damaged','expired','price_variance','refused')),
  reject_reason     text,
  unit_price_minor  bigint check (unit_price_minor is null or unit_price_minor >= 0), -- фактическая цена за закупочную единицу
  batch_no          text,                       -- партия (если указана в накладной)
  expires_at        date,                       -- срок годности принятого
  storage           text,                       -- условия хранения
  batch_id          uuid references public.ingredient_batches(id) on delete set null,
  created_at        timestamptz not null default now()
);
create index if not exists purchase_receipt_lines_receipt_idx on public.purchase_receipt_lines(receipt_id);
create index if not exists purchase_receipt_lines_ing_idx on public.purchase_receipt_lines(ingredient_id);
comment on table public.purchase_receipt_lines is 'Строки приёмки: принято/отклонено/причина, фактическая цена, партия, срок годности';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ingredient_batches_receipt_fk') then
    alter table public.ingredient_batches
      add constraint ingredient_batches_receipt_fk
      foreign key (receipt_id) references public.purchase_receipts(id) on delete set null;
  end if;
end $$;

-- ============ 5. Инвентаризация (§8) ============
-- Снапшот учётного остатка фиксируется при создании сессии; при подтверждении
-- ожидаемый пересчитывается по журналу (учёт параллельных операций), расхождение
-- создаёт корректирующие операции с детерминированным idempotency-ключом
-- (повторное подтверждение не дублирует корректировки).
create table if not exists public.inventory_sessions (
  id             uuid primary key default gen_random_uuid(),
  owner_scope    text not null check (owner_scope in ('user','org')),
  owner_user_id  uuid references public.profiles(id) on delete cascade,
  org_id         uuid references public.organizations(id) on delete cascade,
  title          text not null default 'Инвентаризация',
  filter_note    text,                      -- склад/группа ингредиентов (описание охвата)
  status         text not null default 'counting' check (status in ('counting','review','confirmed','cancelled')),
  expected_snapshot jsonb not null default '[]'::jsonb, -- [{ingredient_id, expected_base, updated_at}] на момент создания
  created_by     uuid not null references public.profiles(id),
  reviewed_by    uuid references public.profiles(id),
  confirmed_by   uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  confirmed_at   timestamptz,
  idempotency_key text not null unique,
  constraint inventory_sessions_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  ),
  constraint inventory_confirmed_fields_check check (
    (status in ('confirmed')) = (confirmed_by is not null and confirmed_at is not null)
  )
);
create index if not exists inventory_sessions_owner_idx on public.inventory_sessions(owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), created_at desc);
comment on table public.inventory_sessions is 'Инвентаризация: снапшот учётных остатков, пересчёт, подтверждение с корректирующими операциями';

create table if not exists public.inventory_lines (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.inventory_sessions(id) on delete cascade,
  ingredient_id uuid not null references public.ingredients(id) on delete restrict,
  expected_base numeric(14,3) not null default 0 check (expected_base >= 0),  -- учётный на момент создания
  counted_base  numeric(14,3) check (counted_base >= 0),                      -- фактический ввод (null — не посчитано)
  reason        text,                                                          -- причина расхождения
  unique (session_id, ingredient_id)
);
create index if not exists inventory_lines_session_idx on public.inventory_lines(session_id);
comment on table public.inventory_lines is 'Строки инвентаризации: учётный остаток, фактический ввод, причина расхождения';

-- ============ 6. Платежи поставщику (§10) ============
-- Только ручная регистрация фактов оплаты; «обязательство» выводится из статусов
-- заказов (sent/confirmed/partially_received без приёмки). Фиктивных подтверждений нет:
-- UI помечает расчёты как зарегистрированные вручную.
create table if not exists public.purchase_payments (
  id           uuid primary key default gen_random_uuid(),
  owner_scope  text not null check (owner_scope in ('user','org')),
  owner_user_id uuid references public.profiles(id) on delete cascade,
  org_id       uuid references public.organizations(id) on delete cascade,
  po_id        uuid not null references public.purchase_orders(id) on delete cascade,
  amount_minor bigint not null check (amount_minor > 0),
  paid_at      date not null default current_date,
  method       text not null default 'transfer' check (method in ('cash','card','transfer','other')),
  note         text,
  created_by   uuid not null references public.profiles(id),
  created_at   timestamptz not null default now(),
  constraint purchase_payments_scope_check check (
    (owner_scope = 'org' and org_id is not null) or (owner_scope = 'user' and owner_user_id is not null)
  )
);
create index if not exists purchase_payments_po_idx on public.purchase_payments(po_id);
comment on table public.purchase_payments is 'Ручная регистрация оплат поставщику (без платёжного контура — статус «зарегистрировано вручную»)';

-- ============ 7. RLS и выдачи ============
alter table public.supplier_contacts enable row level security;
alter table public.supplier_items enable row level security;
alter table public.supplier_item_prices enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.purchase_order_events enable row level security;
alter table public.ingredient_batches enable row level security;
alter table public.batch_events enable row level security;
alter table public.purchase_receipts enable row level security;
alter table public.purchase_receipt_lines enable row level security;
alter table public.inventory_sessions enable row level security;
alter table public.inventory_lines enable row level security;
alter table public.purchase_payments enable row level security;

do $$
declare t text;
begin
  foreach t in array array['supplier_contacts','supplier_items','supplier_item_prices',
                           'purchase_orders','purchase_order_items','purchase_order_events',
                           'ingredient_batches','batch_events','purchase_receipts','purchase_receipt_lines',
                           'inventory_sessions','inventory_lines','purchase_payments'] loop
    execute format('drop policy if exists rls_service_role_all on public.%I', t);
    execute format('create policy rls_service_role_all on public.%I for all to service_role using (true) with check (true)', t);
  end loop;
end $$;

-- Коммерческие условия (поставщики, ассортимент, цены, документы, партии, инвентаризации)
-- видны только своему скоупу: организация не видит данные другой организации (ТЗ §12).
do $$
declare t text;
begin
  -- Таблицы, скоупированные напрямую (owner_scope/org_id/owner_user_id)
  foreach t in array array['purchase_orders','ingredient_batches','purchase_receipts','inventory_sessions','purchase_payments'] loop
    execute format($f$
      drop policy if exists rls_owner_scope on public.%1$I;
      create policy rls_owner_scope on public.%1$I for select to authenticated
        using (
          (owner_scope = 'user' and owner_user_id = auth.uid())
          or (owner_scope = 'org' and public.org_member_can(org_id, auth.uid(), 'orders_view'))
        );
    $f$, t);
  end loop;
end $$;

-- Ассортимент/контакты/цены поставщика — через родительского поставщика
drop policy if exists rls_supplier_contacts_read on public.supplier_contacts;
create policy rls_supplier_contacts_read on public.supplier_contacts for select to authenticated
  using (exists (
    select 1 from public.suppliers s
    where s.id = supplier_contacts.supplier_id
      and ((s.owner_user_id is not null and s.owner_user_id = auth.uid())
           or (s.org_id is not null and public.org_member_can(s.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_supplier_items_read on public.supplier_items;
create policy rls_supplier_items_read on public.supplier_items for select to authenticated
  using (exists (
    select 1 from public.suppliers s
    where s.id = supplier_items.supplier_id
      and ((s.owner_user_id is not null and s.owner_user_id = auth.uid())
           or (s.org_id is not null and public.org_member_can(s.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_supplier_item_prices_read on public.supplier_item_prices;
create policy rls_supplier_item_prices_read on public.supplier_item_prices for select to authenticated
  using (exists (
    select 1 from public.supplier_items si
    join public.suppliers s on s.id = si.supplier_id
    where si.id = supplier_item_prices.supplier_item_id
      and ((s.owner_user_id is not null and s.owner_user_id = auth.uid())
           or (s.org_id is not null and public.org_member_can(s.org_id, auth.uid(), 'orders_view')))
  ));

-- Детальные таблицы — через родителя
drop policy if exists rls_po_items_read on public.purchase_order_items;
create policy rls_po_items_read on public.purchase_order_items for select to authenticated
  using (exists (
    select 1 from public.purchase_orders po
    where po.id = purchase_order_items.po_id
      and ((po.owner_scope = 'user' and po.owner_user_id = auth.uid())
           or (po.owner_scope = 'org' and public.org_member_can(po.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_po_events_read on public.purchase_order_events;
create policy rls_po_events_read on public.purchase_order_events for select to authenticated
  using (exists (
    select 1 from public.purchase_orders po
    where po.id = purchase_order_events.po_id
      and ((po.owner_scope = 'user' and po.owner_user_id = auth.uid())
           or (po.owner_scope = 'org' and public.org_member_can(po.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_batch_events_read on public.batch_events;
create policy rls_batch_events_read on public.batch_events for select to authenticated
  using (exists (
    select 1 from public.ingredient_batches b
    where b.id = batch_events.batch_id
      and ((b.owner_scope = 'user' and b.owner_user_id = auth.uid())
           or (b.owner_scope = 'org' and public.org_member_can(b.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_receipt_lines_read on public.purchase_receipt_lines;
create policy rls_receipt_lines_read on public.purchase_receipt_lines for select to authenticated
  using (exists (
    select 1 from public.purchase_receipts r
    where r.id = purchase_receipt_lines.receipt_id
      and ((r.owner_scope = 'user' and r.owner_user_id = auth.uid())
           or (r.owner_scope = 'org' and public.org_member_can(r.org_id, auth.uid(), 'orders_view')))
  ));

drop policy if exists rls_inventory_lines_read on public.inventory_lines;
create policy rls_inventory_lines_read on public.inventory_lines for select to authenticated
  using (exists (
    select 1 from public.inventory_sessions s
    where s.id = inventory_lines.session_id
      and ((s.owner_scope = 'user' and s.owner_user_id = auth.uid())
           or (s.owner_scope = 'org' and public.org_member_can(s.org_id, auth.uid(), 'orders_view')))
  ));

-- RLS поставщиков: сужаем до скоупа (ранее политики не было — таблица новая по данным)
drop policy if exists rls_suppliers_read on public.suppliers;
create policy rls_suppliers_read on public.suppliers for select to authenticated
  using (
    (owner_user_id is not null and owner_user_id = auth.uid())
    or (org_id is not null and public.org_member_can(org_id, auth.uid(), 'orders_view'))
  );

-- Выдачи контуру приложения
grant select, insert, update, delete on public.suppliers, public.supplier_contacts, public.supplier_items,
  public.supplier_item_prices, public.purchase_orders, public.purchase_order_items, public.purchase_order_events,
  public.ingredient_batches, public.batch_events, public.purchase_receipts, public.purchase_receipt_lines,
  public.inventory_sessions, public.inventory_lines, public.purchase_payments to conditera_app;

-- Чтение для клиентского контура authenticated: RLS-политики выше ограничивают видимость
-- скоупом (организация/частный кондитер); без выдачи политики не работают вовсе.
grant select on public.suppliers, public.supplier_contacts, public.supplier_items, public.supplier_item_prices,
  public.purchase_orders, public.purchase_order_items, public.purchase_order_events,
  public.ingredient_batches, public.batch_events, public.purchase_receipts, public.purchase_receipt_lines,
  public.inventory_sessions, public.inventory_lines, public.purchase_payments to authenticated;

insert into public.audit_log(action, target_type, target_id)
values ('procurement.schema_migrate', 'migration', '20270106000000_procurement');

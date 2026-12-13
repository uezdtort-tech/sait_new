-- 20261213000003_orders_finance.sql
-- Заказы, позиции, история статусов, прямой расчёт покупатель↔кондитер, комиссии, выплаты, финансовый ledger.
-- Деньги — только integer/bigint в копейках. Float для денег запрещён.

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references auth.users(id) on delete restrict,
  conditer_id uuid not null references auth.users(id) on delete restrict,
  status text not null default 'new' check (status in (
    'new','awaiting_payment','payment_reported','payment_confirmed','in_progress',
    'ready','delivering','completed','cancelled','disputed','rejected')),
  total_minor bigint not null check (total_minor >= 0),
  currency char(3) not null default 'RUB',
  delivery_method text not null default 'pickup' check (delivery_method in ('pickup','courier','pickup_point')),
  delivery_address jsonb,
  delivery_at timestamptz,
  contact_name text,
  contact_phone text,
  comment text,
  payment_method_hint text check (payment_method_hint in ('sbp','card','cash','other')),
  payment_instructions jsonb, -- {requisites, bank_hint, phone} — согласованные реквизиты кондитера
  idempotency_key text unique,
  payment_reported_at timestamptz,
  payment_confirmed_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_client_idx on public.orders(client_id, created_at);
create index if not exists orders_conditer_idx on public.orders(conditer_id, created_at);
create index if not exists orders_status_idx on public.orders(status);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  kind text not null default 'product' check (kind in ('product','custom','recipe')),
  title_snapshot text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  qty numeric(10,3) not null check (qty > 0),
  total_minor bigint not null check (total_minor >= 0),
  config jsonb
);
create index if not exists order_items_order_idx on public.order_items(order_id);

create table if not exists public.order_status_history (
  id bigserial primary key,
  order_id uuid not null references public.orders(id) on delete cascade,
  from_status text,
  to_status text not null,
  actor_id uuid references auth.users(id),
  note text,
  created_at timestamptz not null default now()
);
create index if not exists order_history_order_idx on public.order_status_history(order_id, created_at);

-- Машина состояний заказа: допустимые переходы enforced на уровне БД-функции (вызывается API)
create or replace function public.order_transition_allowed(from_status text, to_status text) returns boolean
language sql immutable as $$
  select (from_status, to_status) in (
    ('new','awaiting_payment'), ('new','rejected'), ('new','cancelled'),
    ('awaiting_payment','payment_reported'), ('awaiting_payment','cancelled'),
    ('payment_reported','payment_confirmed'), ('payment_reported','cancelled'), ('payment_reported','disputed'),
    ('payment_confirmed','in_progress'), ('payment_confirmed','cancelled'), ('payment_confirmed','disputed'),
    ('in_progress','ready'), ('in_progress','disputed'), ('in_progress','cancelled'),
    ('ready','delivering'), ('ready','completed'), ('ready','disputed'),
    ('delivering','completed'), ('delivering','disputed'),
    ('completed','disputed'),
    ('disputed','completed'), ('disputed','cancelled'), ('disputed','in_progress')
  )
$$;

-- ============ Прямой расчёт (первая платёжная модель) ============
create table if not exists public.direct_settlements (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  payer_id uuid not null references auth.users(id),
  payee_id uuid not null references auth.users(id),
  amount_minor bigint not null check (amount_minor >= 0),
  currency char(3) not null default 'RUB',
  method text not null check (method in ('sbp','card','cash','other')),
  status text not null default 'awaiting_payment' check (status in ('awaiting_payment','reported','confirmed','rejected','disputed')),
  evidence jsonb not null default '{}'::jsonb, -- заявление покупателя: комментарий, дата/время, ссылка на чек (не деньги платформы)
  confirmed_by uuid references auth.users(id),
  confirmed_at timestamptz,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists direct_settlements_payee_idx on public.direct_settlements(payee_id, status);

-- Отложенный FK: reviews.order_id → orders.id (таблица отзывов создана в 20261213000002)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'reviews_order_fk') then
    alter table public.reviews add constraint reviews_order_fk foreign key (order_id) references public.orders(id) on delete cascade;
  end if;
end $$;

-- ============ Комиссии, выплаты, ledger ============
create table if not exists public.commission_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  scope text not null default 'platform' check (scope in ('platform','category','product')),
  scope_ref uuid,
  percent numeric(5,2) not null default 0,
  fixed_minor bigint not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.payouts (
  id uuid primary key default gen_random_uuid(),
  payee_id uuid not null references auth.users(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null default 'RUB',
  status text not null default 'requested' check (status in ('requested','approved','paid','rejected')),
  method text,
  details jsonb,
  idempotency_key text unique,
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists payouts_payee_idx on public.payouts(payee_id, status);

create table if not exists public.financial_ledger_entries (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null,
  account_code text not null,
  direction text not null check (direction in ('debit','credit')),
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null,
  order_id uuid references public.orders(id) on delete set null,
  actor_user_id uuid references auth.users(id),
  note text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists ledger_transaction_idx on public.financial_ledger_entries(transaction_id);
create index if not exists ledger_order_idx on public.financial_ledger_entries(order_id);

-- ============ Escrow: ВЫКЛЮЧЕННАЯ будущая capability. НЕ ИСПОЛЬЗОВАТЬ в первом релизе. ============
-- Таблица существует только для контракта расширения; код M4 её не использует, feature flag escrow_enabled = false.
create table if not exists public.escrow_holds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid references public.orders(id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  state text not null default 'created' check (state in ('created','funded','held','released','refunded','disputed')),
  is_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

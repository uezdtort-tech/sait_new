-- 20261213000004_recipes_loyalty.sql
-- Маркетплейс рецептов и программа лояльности.

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  conditer_id uuid not null references auth.users(id) on delete restrict,
  title text not null,
  description text not null default '',
  ingredients jsonb not null default '[]'::jsonb, -- [{name, amount, unit}]
  steps jsonb not null default '[]'::jsonb,       -- [{n, text, minutes, temperature_c}]
  allergens text[] not null default '{}',
  is_public boolean not null default false,
  price_minor bigint not null default 0 check (price_minor >= 0),
  version integer not null default 1,
  moderation_state text not null default 'pending' check (moderation_state in ('draft','pending','approved','hidden','rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists recipes_conditer_idx on public.recipes(conditer_id);
create index if not exists recipes_public_idx on public.recipes(is_public, moderation_state);

create table if not exists public.recipe_purchases (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  price_minor bigint not null check (price_minor >= 0),
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  unique (recipe_id, buyer_id)
);
create index if not exists recipe_purchases_buyer_idx on public.recipe_purchases(buyer_id);

-- ============ Лояльность ============
create table if not exists public.partners (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id),
  org_name text not null,
  api_key_hash text, -- sha256, секреты не хранятся открытым текстом
  contact text,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.loyalty_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  points bigint not null default 0 check (points >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.loyalty_accounts(user_id) on delete cascade,
  delta bigint not null check (delta <> 0),
  reason text not null,
  partner_id uuid references public.partners(id),
  order_id uuid,
  idempotency_key text unique,
  created_at timestamptz not null default now()
);
create index if not exists loyalty_tx_account_idx on public.loyalty_transactions(account_id, created_at);

-- Начисление/списание баллов: атомарно, идемпотентно, без ухода баланса в минус
create or replace function public.loyalty_apply(
  p_user_id uuid, p_delta bigint, p_reason text,
  p_partner_id uuid default null, p_order_id uuid default null, p_idempotency_key text default null
) returns bigint language plpgsql
as $$
declare
  v_tx_id uuid;
  v_new_points bigint;
begin
  if p_idempotency_key is not null then
    select id into v_tx_id from public.loyalty_transactions
    where idempotency_key = p_idempotency_key;
    if v_tx_id is not null then
      select points into v_new_points from public.loyalty_accounts where user_id = p_user_id;
      return v_new_points;
    end if;
  end if;
  insert into public.loyalty_accounts(user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  update public.loyalty_accounts
    set points = points + p_delta, updated_at = now()
    where user_id = p_user_id
    returning points into v_new_points;
  if v_new_points < 0 then
    raise exception 'LOYALTY_NEGATIVE_BALANCE';
  end if;
  insert into public.loyalty_transactions(account_id, delta, reason, partner_id, order_id, idempotency_key)
  values (p_user_id, p_delta, p_reason, p_partner_id, p_order_id, p_idempotency_key);
  return v_new_points;
end $$;

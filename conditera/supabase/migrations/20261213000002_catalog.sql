-- 20261213000002_catalog.sql
-- Каталог: категории (дерево 2 уровней), начинки, товары, пункты меню, отзывы и агрегаты рейтингов.

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.categories(id) on delete set null,
  slug text unique not null,
  title text not null,
  description text,
  sort_order integer not null default 0,
  is_active boolean not null default true
);
create index if not exists categories_parent_idx on public.categories(parent_id);

create table if not exists public.fillings (
  id uuid primary key default gen_random_uuid(),
  name text unique not null,
  allergens text[] not null default '{}',
  price_factor numeric(6,3) not null default 1.000
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  conditer_id uuid not null references auth.users(id) on delete restrict,
  org_id uuid references public.organizations(id) on delete set null,
  category_id uuid references public.categories(id) on delete restrict,
  title text not null,
  slug text unique not null,
  description text not null default '',
  price_minor bigint not null check (price_minor >= 0),
  weight_g integer,
  photos jsonb not null default '[]'::jsonb, -- [{url, kind: 'real'|'render'|'studio', alt}]
  is_active boolean not null default false,
  moderation_state text not null default 'pending' check (moderation_state in ('draft','pending','approved','hidden','rejected')),
  availability_note text,
  min_lead_hours integer not null default 48,
  delivery_zones jsonb not null default '[]'::jsonb,
  allergens text[] not null default '{}',
  composition_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists products_conditer_idx on public.products(conditer_id);
create index if not exists products_category_idx on public.products(category_id, is_active);
create index if not exists products_title_trgm_idx on public.products using gin (title gin_trgm_ops);

create table if not exists public.product_fillings (
  product_id uuid not null references public.products(id) on delete cascade,
  filling_id uuid not null references public.fillings(id) on delete restrict,
  primary key (product_id, filling_id)
);

create table if not exists public.menu_items (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  title text not null,
  path text not null,
  location text not null default 'header' check (location in ('header','footer','cabinet')),
  sort_order integer not null default 0,
  is_visible boolean not null default true
);

create table if not exists public.reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null, -- FK добавляется в миграции заказов (20261213000003)
  author_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  conditer_id uuid references auth.users(id) on delete set null,
  rating integer not null check (rating between 1 and 5),
  text text,
  taste_rating integer check (taste_rating between 1 and 5),
  appearance_rating integer check (appearance_rating between 1 and 5),
  communication_rating integer check (communication_rating between 1 and 5),
  delivery_rating integer check (delivery_rating between 1 and 5),
  moderation_state text not null default 'approved' check (moderation_state in ('pending','approved','hidden','rejected')),
  created_at timestamptz not null default now()
);
create unique index if not exists reviews_order_unique_idx on public.reviews(order_id);
create index if not exists reviews_product_idx on public.reviews(product_id, moderation_state);
create index if not exists reviews_conditer_idx on public.reviews(conditer_id, moderation_state);

create table if not exists public.product_ratings (
  product_id uuid primary key references public.products(id) on delete cascade,
  rating_count bigint not null default 0,
  rating_sum bigint not null default 0
);

-- Пересчёт агрегата рейтинга при изменении отзывов (только для product_id)
create or replace function public.refresh_product_rating() returns trigger language plpgsql
as $$
begin
  if new.product_id is null then return new; end if;
  insert into public.product_ratings(product_id, rating_count, rating_sum)
  select new.product_id, count(*), coalesce(sum(rating),0)
  from public.reviews
  where product_id = new.product_id and moderation_state = 'approved'
  on conflict (product_id) do update set rating_count = excluded.rating_count, rating_sum = excluded.rating_sum;
  return new;
end $$;

drop trigger if exists reviews_refresh_rating on public.reviews;
create trigger reviews_refresh_rating after insert or update or delete on public.reviews
for each row execute function public.refresh_product_rating();

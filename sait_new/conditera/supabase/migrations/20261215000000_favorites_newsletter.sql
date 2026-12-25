-- 20261215000000_favorites_newsletter.sql
-- Избранное покупателя (сердечки карточек) и подписка на новости (футер по референсу).

create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);
create index if not exists favorites_user_idx on public.favorites(user_id, created_at);

create table if not exists public.newsletter_subscriptions (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  source text not null default 'footer',
  confirmed boolean not null default false, -- подтверждение двойным opt-in: письмо при настроенном SMTP
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now()
);

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='favorites' and policyname='rls_favorites_own') then
    alter table public.favorites enable row level security;
    create policy rls_favorites_own on public.favorites for all to authenticated
      using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='newsletter_subscriptions' and policyname='rls_service_role_all_newsletter') then
    alter table public.newsletter_subscriptions enable row level security;
    create policy rls_service_role_all_newsletter on public.newsletter_subscriptions for all to service_role using (true) with check (true);
  end if;
end $$;

-- Города платформы: справочник для выбора города в шапке и фильтрации исполнителей.
-- Город исполнителя — profiles.city (текст), выбор города — фильтр витрины.
create table if not exists public.cities (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  is_active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

alter table public.cities enable row level security;
drop policy if exists rls_service_role_all on public.cities;
create policy rls_service_role_all on public.cities for all to service_role using (true) with check (true);
drop policy if exists rls_cities_read on public.cities;
create policy rls_cities_read on public.cities for select to anon, authenticated using (is_active = true);

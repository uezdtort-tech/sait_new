-- 20261215000002_oauth_identities.sql
-- Внешние OAuth-идентичности (Yandex ID / VK ID / Google) по ТЗ §9.4.
-- Автосвязка по email запрещена: аккаунт связывается с провайдером только через
-- подтверждённую идентичность (вход через провайдер), одна идентичность = одна запись.

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('yandex','vk','google')),
  provider_user_id text not null,
  email text,
  display_name text,
  raw_profile jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  unique (provider, provider_user_id)
);
create index if not exists identities_user_idx on auth.identities(user_id);

-- 20261213000001_core_rbac.sql
-- Ядро: расширения, Supabase-совместимая схема auth, профили, RBAC, организации, аудит, события, outbox.
-- Канонический источник схемы — Supabase CLI migrations. Никаких ручных SQL вне миграций.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;
create extension if not exists unaccent;
create extension if not exists btree_gin;
create extension if not exists vector;

-- ============ Схема auth (совместимая с Supabase Auth/GoTrue) ============
create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  aud text default 'authenticated',
  role text default 'authenticated',
  email text unique not null,
  encrypted_password text,
  email_confirmed_at timestamptz,
  invited_at timestamptz,
  confirmation_token text,
  confirmation_sent_at timestamptz,
  recovery_token text,
  recovery_token_created_at timestamptz,
  recovery_sent_at timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb not null default '{}'::jsonb,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  is_sso_user boolean not null default false,
  banned_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists auth.refresh_tokens (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  token text unique not null,
  revoked boolean not null default false,
  parent_token text,
  session_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  not_after timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz
);

create index if not exists refresh_tokens_user_id_idx on auth.refresh_tokens(user_id);
create index if not exists sessions_user_id_idx on auth.sessions(user_id);

-- auth.uid()/auth.role() — совместимый контракт для RLS-политик
create or replace function auth.uid() returns uuid language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable
as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;

-- ============ Профили и RBAC ============
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  avatar_url text,
  active_role_context text not null default 'client',
  city text,
  phone text,
  account_state text not null default 'active' check (account_state in ('active','suspended','deleted')),
  locale text not null default 'ru',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.roles (
  id smallserial primary key,
  slug text unique not null,
  title text not null
);

create table if not exists public.permissions (
  id smallserial primary key,
  slug text unique not null,
  description text not null
);

create table if not exists public.role_permissions (
  role_id smallint not null references public.roles(id) on delete cascade,
  permission_id smallint not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- Фактически назначенные роли пользователя (источник истины сервера, не JWT)
create table if not exists public.user_roles (
  user_id uuid not null references auth.users(id) on delete cascade,
  role_id smallint not null references public.roles(id) on delete cascade,
  granted_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (user_id, role_id)
);

-- ============ Организации ============
create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  org_type text not null check (org_type in ('individual_business','company','studio','supplier','service_provider','venue','courier_company','franchise')),
  legal_name text,
  display_name text not null,
  inn text,
  ogrn text,
  verification_status text not null default 'unverified' check (verification_status in ('unverified','pending','verified','rejected','expired')),
  owner_user_id uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.organization_branches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  address jsonb not null,
  timezone text not null default 'Europe/Moscow',
  is_active boolean not null default true
);

create table if not exists public.organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('invited','active','removed')),
  invited_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create table if not exists public.organization_member_permissions (
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  branch_id uuid references public.organization_branches(id) on delete cascade,
  capability text not null,
  granted_at timestamptz not null default now(),
  primary key (membership_id, branch_id, capability)
);

-- ============ Системные: аудит, rate limit, события, outbox ============
create table if not exists public.audit_log (
  id bigserial primary key,
  actor_user_id uuid references auth.users(id),
  action text not null,
  target_type text,
  target_id text,
  meta jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_actor_idx on public.audit_log(actor_user_id, created_at);
create index if not exists audit_log_target_idx on public.audit_log(target_type, target_id);

create table if not exists public.rate_limit_buckets (
  bucket_key text primary key,
  window_start timestamptz not null default now(),
  count integer not null default 0
);

create table if not exists public.domain_events (
  id bigserial primary key,
  event_type text not null,
  aggregate_type text,
  aggregate_id text,
  payload jsonb,
  created_at timestamptz not null default now()
);
create index if not exists domain_events_type_idx on public.domain_events(event_type, created_at);

-- Transactional outbox: событие пишется в той же транзакции, что и изменение
create table if not exists public.outbox_events (
  id bigserial primary key,
  event_type text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','processing','delivered','failed','dead')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists outbox_pending_idx on public.outbox_events(status, next_attempt_at);

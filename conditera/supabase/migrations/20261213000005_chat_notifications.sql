-- 20261213000005_chat_notifications.sql
-- Чат поддержки (персистентность) и собственная подсистема уведомлений Conditera.

create table if not exists public.chat_threads (
  id uuid primary key default gen_random_uuid(),
  subject text not null default 'Поддержка',
  created_by_user_id uuid not null references auth.users(id) on delete cascade,
  assigned_support_id uuid references auth.users(id),
  status text not null default 'open' check (status in ('open','pending','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chat_threads_user_idx on public.chat_threads(created_by_user_id, updated_at);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.chat_threads(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_kind text not null default 'user' check (sender_kind in ('user','support','system','ai')),
  body text not null,
  attachment jsonb,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_thread_idx on public.chat_messages(thread_id, created_at);

-- ============ Собственная подсистема уведомлений ============
create table if not exists public.notification_templates (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  category text not null check (category in ('security','transactional','service','marketing')),
  locale text not null default 'ru',
  version integer not null default 1,
  subject text not null,
  body text not null,
  variables jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (slug, locale, version)
);
create index if not exists notification_templates_slug_idx on public.notification_templates(slug, locale, is_active);

create table if not exists public.notification_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('security','transactional','service','marketing')),
  channel text not null check (channel in ('in_app','email','sms')),
  enabled boolean not null default true,
  primary key (user_id, category, channel)
);

-- Конфиг провайдера: в БД только ссылка на секрет (secret_ref), не сам секрет
create table if not exists public.notification_provider_configs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('smtp','sms','telegram')),
  name text not null,
  priority integer not null default 100,
  is_active boolean not null default false,
  secret_ref text, -- имя переменной окружения / ссылка в secret store
  last_check_ok boolean,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  template_slug text,
  recipient_user_id uuid references auth.users(id),
  masked_destination text, -- маскированный адрес/телефон, без открытых адресов в логах
  channel text not null check (channel in ('in_app','email','sms')),
  provider_id uuid references public.notification_provider_configs(id),
  status text not null default 'queued' check (status in ('queued','sending','sent','delivered','failed','bounced','complained','cancelled')),
  attempts integer not null default 0,
  last_error text,
  provider_message_id text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  delivered_at timestamptz
);
create index if not exists notification_deliveries_status_idx on public.notification_deliveries(status, created_at);
create index if not exists notification_deliveries_recipient_idx on public.notification_deliveries(recipient_user_id, created_at);

-- In-app уведомления (центр уведомлений)
create table if not exists public.in_app_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists in_app_notifications_user_idx on public.in_app_notifications(user_id, created_at);

-- Telegram-контур «Уездного кондитера»: привязка профилей к боту, одноразовые коды,
-- очередь публикаций канала (auto-post), номера заказов для /track и уведомлений.
-- Аналог миграции 0096 из референс-ТЗ (telegram_user_links, telegram_link_codes).

-- Профиль сайта ↔ chat_id бота. Связь создаётся только явным /link КОД в боте
-- (автосвязка по email запрещена тем же правилом, что и в OAuth).
create table if not exists public.telegram_user_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id bigint not null unique,
  username text,
  linked_at timestamptz not null default now()
);

-- Одноразовые коды привязки: 8 символов A-Z0-9, 30 минут, старые коды инвалидируются.
create table if not exists public.telegram_link_codes (
  code text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists telegram_link_codes_user_idx on public.telegram_link_codes(user_id);

-- Очередь публикаций канала: одобренные посты забирает POST /api/channel/auto-post
-- (cron-runner / host-crontab, каждые 30 минут). Идемпотентность по telegram_message_id.
create table if not exists public.channel_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  body text not null,
  approved boolean not null default false,
  telegram_message_id bigint,
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists channel_posts_pending_idx on public.channel_posts(approved, published_at)
  where approved = true and telegram_message_id is null;

-- Человекочитаемые номера заказов UK-ГГГГ-NNNN (нужны для /track и уведомлений).
create sequence if not exists public.orders_number_seq;
alter table public.orders add column if not exists order_number text unique;
-- Backfill для существующих строк (в демо-сиде заказов нет; на реальной БД — нумерация по дате создания)
update public.orders o set order_number = v.num
from (
  select id, 'UK-' || to_char(created_at, 'YYYY') || '-' ||
    lpad((row_number() over (partition by to_char(created_at, 'YYYY') order by created_at))::text, 4, '0') as num
  from public.orders where order_number is null
) v where o.id = v.id;
-- Sequence продолжить после backfill-номеров (иначе nextval дублирует существующие)
-- (max+1, is_called=false) — корректно и для пустой таблицы заказов (не выдаёт setval(0))
select setval('public.orders_number_seq',
  coalesce((select max((regexp_replace(order_number, '^.*-', ''))::bigint) from public.orders where order_number is not null), 0) + 1, false);

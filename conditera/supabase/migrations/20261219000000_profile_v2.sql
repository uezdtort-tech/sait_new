-- Профиль пользователя v2 (стандартный профиль маркетплейса):
-- личные данные, адрес по умолчанию, предпочтения уведомлений + аватары в БД
-- (storage-схемы в embedded-стеке нет — аватар переживает деплой вместе с БД).

alter table public.profiles
  add column if not exists bio text,                          -- о себе / описание
  add column if not exists birth_date date,                   -- дата рождения
  add column if not exists default_address jsonb,             -- {city, street, note} — адрес доставки по умолчанию
  add column if not exists preferred_contact text not null default 'app'
    check (preferred_contact in ('app','email','phone','telegram')),
  add column if not exists email_notifications boolean not null default true,
  add column if not exists telegram_notifications boolean not null default true;

create table if not exists public.profile_avatars (
  user_id uuid primary key references auth.users(id) on delete cascade,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp')),
  data bytea not null,
  updated_at timestamptz not null default now()
);

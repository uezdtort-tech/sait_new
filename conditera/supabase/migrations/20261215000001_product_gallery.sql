-- 20261215000001_product_gallery.sql
-- Галерея изделия (до 6 фото, главное = первое загруженное): хранилище загруженных файлов
-- и опциональные поля «сахарозаменители» (аллергены уже были в products).

-- Опциональные сахарозаменители, указывает кондитер при заполнении карточки.
alter table public.products
  add column if not exists sugar_substitutes text[] not null default '{}';

-- Загруженные изображения товаров: байты в БД, раздача через GET /api/media/[id].
create table if not exists public.media (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  mime text not null check (mime in ('image/png','image/jpeg','image/webp','image/gif')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 4194304),
  bytes bytea not null,
  created_at timestamptz not null default now()
);
create index if not exists media_owner_idx on public.media(owner_id, created_at desc);

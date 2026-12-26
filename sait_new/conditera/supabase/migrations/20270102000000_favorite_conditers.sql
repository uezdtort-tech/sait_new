-- 20261226000000_favorite_conditers.sql
-- Избранное покупателей на уровне мастеров (§2 ТЗ: первый уровень карточки кондитера).
-- Аналог favorites по структуре и RLS; отдельная таблица — не дублирование сущности,
-- а отдельная связь «покупатель ↔ профиль кондитера».

create table if not exists public.favorite_conditers (
  user_id uuid not null references auth.users(id) on delete cascade,
  conditer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, conditer_id)
);
create index if not exists favorite_conditers_user_idx on public.favorite_conditers(user_id, created_at);

do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='favorite_conditers' and policyname='rls_favorite_conditers_own') then
    alter table public.favorite_conditers enable row level security;
    create policy rls_favorite_conditers_own on public.favorite_conditers for all to authenticated
      using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;

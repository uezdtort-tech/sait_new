-- 20270101000003_wish_intake.sql
-- Панель желания (основополагающий принцип §1–§3): покупатель описывает потребность
-- своими словами, система сама определяет намерение и подбирает пути к результату
-- (готовые изделия / услуги кондитеров / индивидуальный заказ через конструктор).
-- Описание желания сохраняется как бизнес-факт: один владелец, история для улучшения подбора.
create table if not exists public.wishes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,   -- null: гость (без персистентности личности)
  text text not null check (length(text) between 10 and 2000),
  budget_minor bigint check (budget_minor >= 0),                -- ориентир покупателя, не цена
  event_date date,
  city text,
  intent text,                                                  -- products | services | custom | mixed
  matched jsonb,                                                -- снимок подобранных вариантов (что видел пользователь)
  created_at timestamptz not null default now()
);
create index if not exists wishes_user_idx on public.wishes(user_id, created_at);

-- RLS по канону платформы: server-контур — безусловно (service_role),
-- пользователь видит только свои описания желаний.
alter table public.wishes enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'wishes' and policyname = 'rls_service_role_all') then
    create policy rls_service_role_all on public.wishes for all to service_role using (true) with check (true);
  end if;
  if not exists (select 1 from pg_policies where tablename = 'wishes' and policyname = 'rls_wishes_read_own') then
    create policy rls_wishes_read_own on public.wishes for select to authenticated using (user_id = auth.uid());
  end if;
end $$;

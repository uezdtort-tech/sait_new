-- 20270101000000_marketplace_services.sql
-- Маркетплейс услуг кондитеров (§3–§7): типизация карточек каталога (товар/услуга),
-- заявки на услуги с этапом согласования (requested → negotiating → confirmed) и
-- контрофферами исполнителя (order_proposals). Прямой расчёт покупатель↔кондитер сохраняется.
-- Миграция additive: существующие заказы остаются kind='cart', данные не изменяются,
-- кроме типизации ЧЕТЫРЁХ уже существующих карточек услуг (их содержимое не трогается).

-- ============ 1. Карточки каталога: товар или услуга ============
alter table public.products
  add column if not exists kind text not null default 'good',
  add column if not exists price_note text,          -- принцип расчёта («от 1800 ₽, зависит от числа участников»)
  add column if not exists service_options jsonb not null default '[]'::jsonb,  -- [{name, price_minor, note}]
  add column if not exists service_terms text;       -- условия получения/доставки/ограничения услуги
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'products_kind_check') then
    alter table public.products add constraint products_kind_check check (kind in ('good','service'));
  end if;
end $$;
create index if not exists products_kind_idx on public.products(kind) where is_active = true;

-- ============ 2. Заказы: тип (корзина/заявка на услугу) + статусы согласования ============
alter table public.orders add column if not exists kind text not null default 'cart';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_kind_check') then
    alter table public.orders add constraint orders_kind_check check (kind in ('cart','service'));
  end if;
end $$;

alter table public.orders drop constraint if exists orders_status_check;
alter table public.orders add constraint orders_status_check check (status in (
  'requested','negotiating','confirmed','new','awaiting_payment','payment_reported',
  'payment_confirmed','in_progress','ready','delivering','completed','cancelled','disputed','rejected'));

-- Параметры заявки на услугу: дата, пожелания, референсы, выбранные опции, контакты.
alter table public.orders add column if not exists service_request jsonb;

-- ============ 3. Позиции заказа: kind + 'service' ============
alter table public.order_items drop constraint if exists order_items_kind_check;
alter table public.order_items add constraint order_items_kind_check
  check (kind in ('product','custom','recipe','service'));

-- ============ 4. Контрофферы исполнителя по заявке на услугу ============
-- Существенное содержание предложения фиксируется строкой и не редактируется;
-- новое предложение = новая строка (старые получают status='superseded').
create table if not exists public.order_proposals (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  conditer_id uuid not null references auth.users(id) on delete cascade,
  price_minor bigint not null check (price_minor > 0),
  lead_note text,            -- срок исполнения («5 дней», «к дате события»)
  terms text,                -- согласуемые условия: состав/объём, доставка, ограничения
  message text,              -- пояснение кондитера покупателю
  status text not null default 'open' check (status in ('open','accepted','declined','superseded')),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists order_proposals_order_idx on public.order_proposals(order_id, created_at);
create index if not exists order_proposals_conditer_idx on public.order_proposals(conditer_id, status);

-- RLS: предложения видят/создают только стороны заказа (+ service-контур приложения).
alter table public.order_proposals enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'order_proposals' and policyname = 'rls_service_role_all') then
    create policy rls_service_role_all on public.order_proposals for all
      using (current_setting('request.jwt.claims', true)::jsonb ->> 'role' in ('service_role','postgres'))
      with check (current_setting('request.jwt.claims', true)::jsonb ->> 'role' in ('service_role','postgres'));
  end if;
  if not exists (select 1 from pg_policies where tablename = 'order_proposals' and policyname = 'rls_proposals_parties') then
    create policy rls_proposals_parties on public.order_proposals for select
      using (exists (
        select 1 from public.orders o
        where o.id = order_id
          and (o.client_id = (select auth.uid()) or o.conditer_id = (select auth.uid()))
      ));
  end if;
end $$;

-- ============ 5. Машина состояний: этап согласования заявки на услугу ============
create or replace function public.order_transition_allowed(from_status text, to_status text) returns boolean
language sql immutable as $$
  select (from_status, to_status) in (
    -- Заявка на услугу: согласование условий
    ('requested','negotiating'),      -- кондитер предложил свои условия
    ('requested','awaiting_payment'), -- кондитер принял заявку по базовым условиям карточки
    ('requested','rejected'),         -- кондитер отклонил заявку
    ('requested','cancelled'),        -- покупатель отменил заявку
    ('negotiating','confirmed'),      -- покупатель подтвердил предложенные условия (фиксация цены)
    ('negotiating','rejected'),       -- кондитер отозвал согласование и отклонил заказ
    ('negotiating','cancelled'),      -- покупатель отказался от согласования
    ('confirmed','awaiting_payment'), -- кондитер открыл этап оплаты по согласованным условиям
    ('confirmed','cancelled'),        -- отмена до оплаты по согласию сторон
    -- Корзинные заказы (существующая логика)
    ('new','awaiting_payment'), ('new','rejected'), ('new','cancelled'),
    ('awaiting_payment','payment_reported'), ('awaiting_payment','cancelled'),
    ('payment_reported','payment_confirmed'), ('payment_reported','cancelled'), ('payment_reported','disputed'),
    ('payment_confirmed','in_progress'), ('payment_confirmed','cancelled'), ('payment_confirmed','disputed'),
    ('in_progress','ready'), ('in_progress','disputed'), ('in_progress','cancelled'),
    ('ready','delivering'), ('ready','completed'), ('ready','disputed'),
    ('delivering','completed'), ('delivering','disputed'),
    ('completed','disputed'),
    ('disputed','completed'), ('disputed','cancelled'), ('disputed','in_progress')
  )
$$;

-- ============ 6. Типизация существующих карточек услуг (реальные демо-позиции) ============
update public.products set
  kind = 'service',
  price_note = 'Цена за выезд до 3 часов: 5 000 ₽. Каждый дополнительный час — 1 200 ₽. Ингредиенты включены.',
  service_options = '[{"name":"Дополнительный час работы","price_minor":120000,"note":"продление обслуживания"},{"name":"Десертный стол на 10 гостей","price_minor":1500000,"note":"мини-набор из 5 позиций"}]'::jsonb,
  service_terms = 'Выезд по Туле и области (за городом — +30 ₽/км). Требуется доступ к розетке и воде. Финальная программа согласуется заранее.'
  where slug = 'vyezd-konditer-3h';

update public.products set
  kind = 'service',
  price_note = 'Базовая цена — до 3 часов на 10 участников, 1 800 ₽/участник. Группа до 12 человек.',
  service_options = '[{"name":"Каждый дополнительный участник","price_minor":180000,"note":"сверх 10 включённых"},{"name":"Выезд на дом","price_minor":300000,"note":"по Туле, кроме оборудования"}]'::jsonb,
  service_terms = 'Мастер-класс длится 2,5–3 часа. Всё оборудование и продукты входят в стоимость. Возраст 6+. Запись не позднее чем за 48 часов.'
  where slug = 'mk-kapkeyki';

update public.products set
  kind = 'service',
  price_note = 'Сладкий стол на 20 гостей — 34 000 ₽. Итоговая цена зависит от программы мероприятия.',
  service_options = '[{"name":"Каждый дополнительный гость","price_minor":120000,"note":"сверх 20 включённых"},{"name":"Оформление зоны стола","price_minor":500000,"note":"скатерти, декор, подписи"}]'::jsonb,
  service_terms = 'Монтаж стола за 1,5 часа до начала. Требуется отдельный стол и доступ к сети. Дегустационная встреча — за 5 дней.'
  where slug = 'sweet-stol-20';

update public.products set
  kind = 'service',
  price_note = '500 ₽ за заказ до 5 кг в черте Тулы. За городом — по договорённости.',
  service_options = '[{"name":"Срочная доставка (в день заказа)","price_minor":30000,"note":"при наличии слота"}]'::jsonb,
  service_terms = 'Доставка в согласованный интервал. Сумма заказа роли не играет; хрупкие ярусы перевозятся в холодильнике.'
  where slug = 'dostavka-tula-courier';

-- Прямой заказ из конструктора (сквозной процесс: конфигурация → рецепт → цена → заказ).
--
-- 1. cake_component_recipes — детерминированная связь «позиция словаря → производственная
--    карта (рецепт)». Основание подбора рецепта по конфигурации: начинка с привязанной
--    картой позволяет собрать заказ автоматически; без карты комбинация требует
--    согласования с кондитером (случайный рецепт подставляться не может).
-- 2. cake_projects.diameter_cm — желаемый диаметр изделия (информационный параметр ТЗ,
--    попадает в снимок спецификации заказа; тарифов на диаметр в БД нет — на цену не влияет).
-- 3. cake_projects.client_key — ключ идемпотентности отправки формы: повторная/конкурентная
--    отправка одной и той же конфигурации не создаёт второй проект/заказ.
--
-- Бэкфилл связей выполняется детерминированно из библиотеки начинок: заголовок карты имеет
-- строгий формат ««<название начинки>» — производственная карта», поэтому join по точному
-- совпадению без эвристик. Случайные/приблизительные соответствия не создаются.

-- ---------------------------------------------------------------- связка словарь ↔ карты
create table if not exists public.cake_component_recipes (
  component_id uuid not null references public.cake_components(id) on delete cascade,
  recipe_id    uuid not null references public.recipes(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (component_id, recipe_id)
);

alter table public.cake_component_recipes enable row level security;

do $$ begin
  create policy cake_component_recipes_read on public.cake_component_recipes
    for select to conditera_app using (true);
exception when duplicate_object then null; end $$;

grant select on public.cake_component_recipes to conditera_app;
grant select on public.cake_component_recipes to authenticated;

-- Бэкфилл: только точное соответствие формату заголовка производственной карты.
insert into public.cake_component_recipes(component_id, recipe_id)
select c.id, r.id
from public.cake_components c
join public.recipes r
  on r.title = '«' || c.name || '» — производственная карта'
where c.kind = 'filling'
on conflict do nothing;

-- --------------------------------------------------------------- параметры проекта/идемпотентность
alter table public.cake_projects add column if not exists diameter_cm smallint;
do $$ begin
  alter table public.cake_projects add constraint cake_projects_diameter_cm_check
    check (diameter_cm is null or diameter_cm between 4 and 200);
exception when duplicate_object then null; end $$;

alter table public.cake_projects add column if not exists client_key uuid;
create unique index if not exists cake_projects_client_key_key
  on public.cake_projects(client_key) where client_key is not null;

comment on table public.cake_component_recipes is
  'Детерминированная связь позиции словаря конструктора с производственной картой (рецептом); подбор только по явной связи';
comment on column public.cake_projects.diameter_cm is 'Желаемый диаметр изделия, см (информационный, в снимок спецификации)';
comment on column public.cake_projects.client_key is 'Ключ идемпотентности отправки формы конструктора (клиентский UUID)';

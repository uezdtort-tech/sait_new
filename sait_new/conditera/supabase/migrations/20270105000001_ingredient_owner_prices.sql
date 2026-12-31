-- Закупочные цены с Ownership (ТЗ §3, §5): платформенная номенклатура глобальна
-- (имена, единицы, аллергены), а закупочные цены — хозяйственные данные кондитера или
-- организации (свои поставщики). Для позиций скоупа user/org цена хранится в самой
-- позиции (ingredients.price_minor); для глобальных позиций кондитер ведёт СВОЮ цену
-- как перекрытие в ingredient_prices (owner_scope) — история цен сохраняется.
alter table public.ingredient_prices
  add column if not exists owner_scope text check (owner_scope in ('user','org')),
  add column if not exists org_id uuid references public.organizations(id) on delete cascade,
  add column if not exists owner_user_id uuid references public.profiles(id) on delete cascade;

comment on column public.ingredient_prices.owner_scope is 'null = глобальная цена позиции; user/org = закупочная цена частного кондитера или организации';

create index if not exists ingredient_prices_owner_idx
  on public.ingredient_prices(ingredient_id, owner_scope, coalesce(org_id::text,''), coalesce(owner_user_id::text,''), effective_from desc);

grant select, insert, update, delete on public.ingredient_prices to conditera_app;
insert into public.audit_log(action, target_type, target_id)
values ('production_economics.owner_prices', 'migration', '20270105000001_ingredient_owner_prices');

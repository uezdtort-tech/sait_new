-- Cake Builder (ТЗ §3.5): конструктор индивидуального торта.
-- Словарь компонентов + проект изделия + предложения исполнителей (ТЗ §3.6: переговоры
-- хранят историю версий и не меняют предыдущие предложения задним числом).

-- ---------- Permissions ----------
insert into public.permissions(slug, description) values
  ('builder.manage', 'Управление словарём конструктора (админ)'),
  ('builder.offer',  'Приём заявок конструктора и отправка предложений (исполнители)')
on conflict (slug) do update set description = excluded.description;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.slug in ('builder.manage')
where r.slug in ('admin', 'super_admin')
on conflict do nothing;

insert into public.role_permissions(role_id, permission_id)
select r.id, p.id from public.roles r join public.permissions p on p.slug in ('builder.offer')
where r.slug in ('conditer', 'studio', 'admin', 'super_admin')
on conflict do nothing;

-- ---------- Словарь компонентов конструктора ----------
create table if not exists public.cake_components (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('shape','base','filling','soaking','coating','style','decor')),
  slug          text not null unique,
  name          text not null,
  description   text,
  price_minor   integer not null default 0 check (price_minor >= 0),
  price_unit    text not null default 'fixed' check (price_unit in ('fixed','per_kg')),
  allergens     text[] not null default '{}',
  is_active     boolean not null default true,
  sort          integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists cake_components_kind_idx on public.cake_components(kind, sort) where is_active;

-- ---------- Проект изделия (Cake Project, ТЗ §3.5) ----------
create table if not exists public.cake_projects (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles(id) on delete cascade,
  status              text not null default 'submitted'
                      check (status in ('draft','submitted','offer_received','accepted','declined','completed','cancelled')),
  product_type        text not null,
  occasion            text,
  event_date          date,
  guests              integer,
  shape_id            uuid references public.cake_components(id),
  tiers               integer not null default 1 check (tiers between 1 and 5),
  weight_hint         text,
  base_id             uuid references public.cake_components(id),
  filling_id          uuid references public.cake_components(id),
  soaking_id          uuid references public.cake_components(id),
  coating_id          uuid references public.cake_components(id),
  palette             text,
  style_id            uuid references public.cake_components(id),
  inscription         text,
  decorations         jsonb not null default '[]' check (jsonb_array_length(decorations) <= 5),
  dietary             text,
  budget_min_minor    integer,
  budget_max_minor    integer,
  city                text,
  address             text,
  delivery_method     text not null default 'pickup' check (delivery_method in ('courier','pickup','pickup_point')),
  delivery_window     text,
  ref_urls            text[] not null default '{}',
  comment             text,
  estimate_minor      integer,
  assigned_conditer_id uuid references public.profiles(id),
  order_id            uuid,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists cake_projects_user_idx on public.cake_projects(user_id, created_at desc);
create index if not exists cake_projects_status_idx on public.cake_projects(status, created_at desc);

-- ---------- Предложения исполнителей (ТЗ §3.6: snapshot, история версий) ----------
create table if not exists public.cake_offers (
  id             uuid primary key default gen_random_uuid(),
  project_id     uuid not null references public.cake_projects(id) on delete cascade,
  conditer_id    uuid not null references public.profiles(id) on delete cascade,
  price_minor    integer not null check (price_minor > 0),
  composition    text,
  lead_days      integer,
  delivery_terms text,
  notes          text,
  status         text not null default 'sent' check (status in ('sent','accepted','declined','withdrawn')),
  version        integer not null default 1,
  created_at     timestamptz not null default now()
);
create index if not exists cake_offers_project_idx on public.cake_offers(project_id, created_at desc);
create index if not exists cake_offers_conditer_idx on public.cake_offers(conditer_id, created_at desc);

-- Неизменность существенного содержания предложения (цена/состав/срок) задним числом:
-- обновлять можно только статус (accepted/declined/withdrawn).
create or replace function public.cake_offers_immutable() returns trigger as $$
begin
  if new.price_minor is distinct from old.price_minor
     or new.composition is distinct from old.composition
     or new.lead_days is distinct from old.lead_days
     or new.delivery_terms is distinct from old.delivery_terms
     or new.conditer_id is distinct from old.conditer_id
     or new.project_id is distinct from old.project_id then
    raise exception 'Предложение нельзя менять задним числом — отправьте новую версию';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists cake_offers_immutable_trg on public.cake_offers;
create trigger cake_offers_immutable_trg before update on public.cake_offers
  for each row execute function public.cake_offers_immutable();

-- ---------- Демо-словарь конструктора ----------
insert into public.cake_components(kind, slug, name, description, price_minor, price_unit, allergens, sort) values
  -- формы
  ('shape','shape-round','Круглый','Классика: 1–3 яруса', 0, 'fixed', '{}', 1),
  ('shape','shape-square','Квадратный','Строгая геометрия', 0, 'fixed', '{}', 2),
  ('shape','shape-heart','Сердце','Для романтических поводов', 30000, 'fixed', '{}', 3),
  ('shape','shape-tiered','Многоярусный','2–5 ярусов с подставкой', 80000, 'fixed', '{}', 4),
  ('shape','shape-bento','Bento-торт','Мини-формат в коробке', 0, 'fixed', '{}', 5),
  -- основы
  ('base','base-biscuit','Бисквит ванильный','Воздушный, на натуральной ванили', 0, 'per_kg', '{глютен, яйцо, молоко}', 1),
  ('base','base-chocolate','Шоколадный бисквит','Какао 70%, горький', 5000, 'per_kg', '{глютен, яйцо, молоко}', 2),
  ('base','base-redvelvet','Красный бархат','С кефиром и какао', 7000, 'per_kg', '{глютен, яйцо, молоко}', 3),
  ('base','base-nut','Ореховый','Фундук/миндаль в корже', 9000, 'per_kg', '{орехи, яйцо, глютен}', 4),
  ('base','base-glutenfree','Без глютена','Рисовая и миндальная мука', 12000, 'per_kg', '{орехи, яйцо}', 5),
  -- начинки
  ('filling','fill-mango-passion','Манго-маракуйя','Кисло-сладкое пюре с кремом', 8000, 'per_kg', '{}', 1),
  ('filling','fill-salted-caramel','Солёная карамель','Домашняя карамель с морской солью', 7000, 'per_kg', '{молоко}', 2),
  ('filling','fill-raspberry','Малина-лайм','Свежая малина и лаймовый курд', 9000, 'per_kg', '{молоко, яйцо}', 3),
  ('filling','fill-nutella','Ореховая нуга','Крем-нуга с жареным фундуком', 10000, 'per_kg', '{орехи, молоко}', 4),
  ('filling','fill-cheesecake','Чизкейк-крем','Сливочный сыр, ваниль', 6000, 'per_kg', '{молоко, яйцо}', 5),
  ('filling','fill-cherry','Вишня в собственном соку','С коньячной пропиткой', 7000, 'per_kg', '{}', 6),
  -- пропитки
  ('soaking','soak-classic','Классический сироп','Сахар + вода + ароматизатор', 0, 'per_kg', '{}', 1),
  ('soaking','soak-liqueur','Ликёрная','Амаретто/Бейлис — для взрослых', 3000, 'per_kg', '{}', 2),
  ('soaking','soak-citrus','Цитрусовая','Апельсиновый сироп', 1000, 'per_kg', '{}', 3),
  ('soaking','soak-none','Без пропитки','—', 0, 'per_kg', '{}', 4),
  -- покрытия
  ('coating','coat-cream','Кремовый («под нож»)','Швейцарская меренга', 0, 'per_kg', '{молоко, яйцо}', 1),
  ('coating','coat-ganache','Ганаш','Шоколад + сливки', 8000, 'per_kg', '{молоко}', 2),
  ('coating','coat-fondant','Сахарная паста','Гладкое покрытие для фигур', 12000, 'per_kg', '{}', 3),
  ('coating','coat-mirror','Зеркальная глазурь','Глянец, требует ровной формы', 15000, 'per_kg', '{молоко}', 4),
  -- стили
  ('style','style-minimal','Минимализм','Чистые линии, приглушённые тона', 0, 'fixed', '{}', 1),
  ('style','style-rustic','Рустик','«Естественная» фактура, живые цветы', 20000, 'fixed', '{}', 2),
  ('style','style-provence','Прованс','Пудровые тона, флористика', 25000, 'fixed', '{}', 3),
  ('style','style-kids','Детский','Яркие цвета, тематические фигурки', 30000, 'fixed', '{}', 4),
  ('style','style-ornate','Пышный декор','Многоуровневый декор, ручная роспись', 60000, 'fixed', '{}', 5),
  -- декор (самостоятельные элементы, ≤5 на проект)
  ('decor','decor-flowers','Живые/сахарные цветы','Композиция из безопасных для пищи цветов', 30000, 'fixed', '{}', 1),
  ('decor','decor-figurine','Фигурка персонажа','Ручная лепка по теме', 25000, 'fixed', '{}', 2),
  ('decor','decor-number','Цифра/буквы','Год, возраст, имена', 10000, 'fixed', '{}', 3),
  ('decor','decor-drip','Ганаш-подтёки','Шоколадные потёки по краю', 8000, 'fixed', '{}', 4),
  ('decor','decor-gold','Золото (пищевое)','Поталь или кандурин', 15000, 'fixed', '{}', 5),
  ('decor','decor-macarons','Макаронсе','Венок из макаронсе вокруг', 22000, 'fixed', '{орехи, молоко}', 6),
  ('decor','decor-topper','Топпер','Акриловый или бумажный топпер', 5000, 'fixed', '{}', 7),
  ('decor','decor-photo','Фотопечать','Пищевая печать на сахарной бумаге', 12000, 'fixed', '{яйцо}', 8)
on conflict (slug) do nothing;

-- ---------- Навигация: пункт «Конструктор» ----------
insert into public.menu_items(slug, title, path, location, sort_order, is_visible)
values ('menu-constructor', 'Конструктор', '/constructor', 'header', 2, true)
on conflict (slug) do update set title = excluded.title, path = excluded.path, is_visible = true;

insert into public.audit_log(action, target_type, target_id)
values ('builder.schema_migrate', 'migration', '20261220000000_cake_builder');

-- Этап B: приложение не подключается под суперпользователем.
-- Три контура: conditera_app (runtime приложения), conditera_migrator (миграции/сид), postgres (bootstrap кластера).
-- RLS остаётся обязательной границей: app-роль НЕ супер и НЕ bypassrls — доступ даётся только политиками
-- rls_service_role_all (server-side контур) и пользовательскими политиками для authenticated (GoTrue-конвенция).

-- ---------- 1. Роли контуров ----------
-- Роли кластера conditera_app (runtime, INHERIT) и conditera_migrator (миграции/сид) создаёт
-- bootstrap-контур (scripts/runtime/db-bootstrap.mjs от администратора кластера): CREATE/ALTER ROLE —
-- привилегия суперпользователя/CREATEROLE. Пароли задаются из env при подготовке среды, не в git.
-- Ниже — только права на объекты БД (владелец объектов — conditera_migrator).

-- ---------- 2. Минимальные полномочия runtime-контура ----------
grant usage on schema public, auth to conditera_app;


-- Данные приложения: CRUD под контролем RLS и серверной авторизации
grant select, insert, update, delete on all tables in schema public to conditera_app;


-- auth-контур: точечно, без системных колонок и без delete (GoTrue-совместимая схема)
grant select (id, email, encrypted_password, email_confirmed_at, confirmation_token,
              recovery_token, last_sign_in_at, raw_app_meta_data, raw_user_meta_data,
              banned_until, created_at, updated_at)
  on auth.users to conditera_app;

grant insert, update (encrypted_password, email_confirmed_at, confirmation_token,
                      recovery_token, last_sign_in_at, raw_app_meta_data, raw_user_meta_data,
                      banned_until, updated_at)
  on auth.users to conditera_app;

grant select, insert, update on auth.sessions, auth.refresh_tokens, auth.identities to conditera_app;


grant usage, select on all sequences in schema public to conditera_app;

grant usage, select on all sequences in schema auth to conditera_app;

grant execute on all functions in schema public to conditera_app;

grant execute on all functions in schema auth to conditera_app;


-- ---------- 3. Контур миграций: DDL на public, запись для сида ----------
grant usage, create on schema public to conditera_migrator;

grant usage on schema auth to conditera_migrator;

grant select, insert, update, delete on all tables in schema public, auth to conditera_migrator;

grant usage, select on all sequences in schema public, auth to conditera_migrator;

grant execute on all functions in schema public, auth to conditera_migrator;

-- журнал миграций
grant usage, create on schema supabase_migrations to conditera_migrator;

grant select, insert, update on all tables in schema supabase_migrations to conditera_migrator;


-- Будущие объекты, созданные мигратором, доступны runtime-контуру автоматически
alter default privileges for role conditera_migrator in schema public
  grant select, insert, update, delete on tables to conditera_app;

alter default privileges for role conditera_migrator in schema public
  grant usage, select on sequences to conditera_app;

alter default privileges for role conditera_migrator in schema public
  grant execute on functions to conditera_app;


-- ---------- 4. RLS на таблицах, где он ещё не включён ----------
do $$
declare t text;

begin
  foreach t in array array[
    'ai_feedback','ai_tool_calls','audit_log','cake_components','cake_offers','cake_projects',
    'categories','channel_posts','commission_rules','domain_events','escrow_holds','fillings',
    'financial_ledger_entries','knowledge_document_versions','knowledge_feedback','knowledge_jobs',
    'knowledge_retrieval_logs','media','menu_items','notification_deliveries',
    'notification_provider_configs','notification_templates','outbox_events','partners','payouts',
    'permissions','product_fillings','profile_avatars','rate_limit_buckets','role_permissions',
    'roles','telegram_link_codes','telegram_user_links','voice_consents','voice_sessions'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists rls_service_role_all on public.%I', t);

    execute format('create policy rls_service_role_all on public.%I for all to service_role using (true) with check (true)', t);

  end loop;

end $$;


-- ---------- 5. Пользовательские политики (для прямого доступа authenticated, GoTrue-конвенция) ----------
-- Справочники витрины: публичное чтение
drop policy if exists rls_cake_components_read on public.cake_components;
create policy rls_cake_components_read on public.cake_components for select to anon, authenticated
  using (is_active = true);
drop policy if exists rls_categories_read on public.categories;
create policy rls_categories_read on public.categories for select to anon, authenticated using (true);
drop policy if exists rls_menu_items_read on public.menu_items;
create policy rls_menu_items_read on public.menu_items for select to anon, authenticated using (true);
drop policy if exists rls_fillings_read on public.fillings;
create policy rls_fillings_read on public.fillings for select to anon, authenticated using (true);
drop policy if exists rls_roles_read on public.roles;
create policy rls_roles_read on public.roles for select to anon, authenticated using (true);
drop policy if exists rls_permissions_read on public.permissions;
create policy rls_permissions_read on public.permissions for select to anon, authenticated using (true);
drop policy if exists rls_media_read on public.media;
create policy rls_media_read on public.media for select to anon, authenticated using (true);
drop policy if exists rls_product_fillings_read on public.product_fillings;
create policy rls_product_fillings_read on public.product_fillings for select to anon, authenticated using (true);


-- Проекты конструктора: владелец (ТЗ §3.5: проект принадлежит покупателю)
drop policy if exists rls_cake_projects_read_own on public.cake_projects;
create policy rls_cake_projects_read_own on public.cake_projects for select to authenticated
  using (user_id = auth.uid());
drop policy if exists rls_cake_projects_insert_own on public.cake_projects;
create policy rls_cake_projects_insert_own on public.cake_projects for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists rls_cake_projects_update_own on public.cake_projects;
create policy rls_cake_projects_update_own on public.cake_projects for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());


-- Предложения: исполнитель видит свои; автор проекта видит предложения на свой проект (ТЗ §3.6)
drop policy if exists rls_cake_offers_conditer on public.cake_offers;
create policy rls_cake_offers_conditer on public.cake_offers for select to authenticated
  using (conditer_id = auth.uid());
drop policy if exists rls_cake_offers_client on public.cake_offers;
create policy rls_cake_offers_client on public.cake_offers for select to authenticated
  using (exists (select 1 from public.cake_projects p where p.id = cake_offers.project_id and p.user_id = auth.uid()));


-- Уведомления о доставке: получатель
drop policy if exists rls_notification_deliveries_own on public.notification_deliveries;
create policy rls_notification_deliveries_own on public.notification_deliveries for select to authenticated
  using (recipient_user_id = auth.uid());


-- Telegram-привязка и голосовые сессии: владелец
drop policy if exists rls_telegram_links_own on public.telegram_user_links;
create policy rls_telegram_links_own on public.telegram_user_links for select to authenticated
  using (user_id = auth.uid());
drop policy if exists rls_voice_sessions_own on public.voice_sessions;
create policy rls_voice_sessions_own on public.voice_sessions for select to authenticated
  using (user_id = auth.uid());
drop policy if exists rls_voice_consents_own on public.voice_consents;
create policy rls_voice_consents_own on public.voice_consents for select to authenticated
  using (user_id = auth.uid());


-- favorites: service-политика отсутствовала (дефект) — добавить, не трогая пользовательские
drop policy if exists rls_service_role_all on public.favorites;
drop policy if exists rls_service_role_all on public.favorites;
create policy rls_service_role_all on public.favorites for all to service_role using (true) with check (true);


-- ---------- 6. auth-схема: RLS как в GoTrue ----------
do $$
declare t text;

begin
  foreach t in array array['users','sessions','refresh_tokens','identities'] loop
    execute format('alter table auth.%I enable row level security', t);

    execute format('drop policy if exists rls_service_role_all on auth.%I', t);

    execute format('create policy rls_service_role_all on auth.%I for all to service_role using (true) with check (true)', t);

  end loop;

end $$;


-- Пользователь видит свою учётную запись и свои сессии (не чужие)
drop policy if exists rls_users_read_own on auth.users;
create policy rls_users_read_own on auth.users for select to authenticated using (id = auth.uid());
drop policy if exists rls_sessions_read_own on auth.sessions;
create policy rls_sessions_read_own on auth.sessions for select to authenticated using (user_id = auth.uid());
drop policy if exists rls_refresh_tokens_read_own on auth.refresh_tokens;
create policy rls_refresh_tokens_read_own on auth.refresh_tokens for select to authenticated using (user_id = auth.uid());
drop policy if exists rls_identities_read_own on auth.identities;
create policy rls_identities_read_own on auth.identities for select to authenticated using (user_id = auth.uid());


-- ---------- 7. Владелец объектов этой БД — контур миграций (не суперпользователь) ----------
-- Точечный перенос владения (не разрушительно): таблицы, последовательности, представления и
-- прикладные функции в public/auth/supabase_migrations. Объекты расширений и системные остаются
-- у postgres (администратор кластера: initdb, extensions, создание БД).
do $$
declare r record;
begin
  for r in
    select c.oid, c.relname, n.nspname, c.relkind
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_depend d on d.classid = 'pg_class'::regclass and d.objid = c.oid
          and d.deptype in ('a', 'i')
    where n.nspname in ('public', 'auth', 'supabase_migrations')
      and c.relkind in ('r', 'S', 'v', 'm')
      and pg_get_userbyid(c.relowner) = 'postgres'
      and d.objid is null
  loop
    execute format(
      'alter %s %I.%I owner to conditera_migrator',
      case r.relkind when 'S' then 'sequence' when 'v' then 'view' when 'm' then 'materialized view' else 'table' end,
      r.nspname, r.relname
    );
  end loop;

  for r in
    select p.oid, p.proname, n.nspname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    left join pg_depend d on d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e'
    where n.nspname in ('public', 'auth', 'supabase_migrations')
      and pg_get_userbyid(p.proowner) = 'postgres'
      and p.prokind in ('f', 'p')
      and d.objid is null
  loop
    execute format('alter function %I.%I(%s) owner to conditera_migrator', r.nspname, r.proname, r.args);
  end loop;

  if exists (select 1 from pg_namespace where nspname = 'auth' and pg_get_userbyid(nspowner) = 'postgres') then
    alter schema auth owner to conditera_migrator;
  end if;
  if exists (select 1 from pg_namespace where nspname = 'supabase_migrations' and pg_get_userbyid(nspowner) = 'postgres') then
    alter schema supabase_migrations owner to conditera_migrator;
  end if;
end $$;


insert into public.audit_log(action, target_type, target_id)
values ('security.runtime_roles_separated', 'migration', '20261222000000_runtime_roles_rls');


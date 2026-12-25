-- 20261213000007_rls.sql
-- RLS на пользовательских таблицах. Роли: anon / authenticated / service_role (совместимо с Supabase).
-- service_role — серверный контур: полный доступ по политикам ниже.
-- Локальный dev-runtime: приложение работает серверно через service-подключение; RLS остаётся последней линией защиты.

-- Вспомогательное: сброс предыдущих политик при повторном применении (миграция идемпотентна)
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and policyname like 'rls_%'
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- ---------- service_role: полный серверный доступ ----------
do $$
declare t record;
begin
  for t in
    select table_name from information_schema.tables
    where table_schema='public' and table_type='BASE TABLE'
  loop
    execute format('create policy rls_service_role_all on public.%I for all to service_role using (true) with check (true)', t.table_name);
  end loop;
end $$;

-- ---------- включение RLS ----------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.organizations enable row level security;
alter table public.organization_branches enable row level security;
alter table public.organization_members enable row level security;
alter table public.organization_member_permissions enable row level security;
alter table public.products enable row level security;
alter table public.reviews enable row level security;
alter table public.product_ratings enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_status_history enable row level security;
alter table public.direct_settlements enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_purchases enable row level security;
alter table public.loyalty_accounts enable row level security;
alter table public.loyalty_transactions enable row level security;
alter table public.chat_threads enable row level security;
alter table public.chat_messages enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.in_app_notifications enable row level security;
alter table public.ai_conversations enable row level security;
alter table public.ai_messages enable row level security;
alter table public.knowledge_sources enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.knowledge_embeddings enable row level security;
alter table public.knowledge_acl enable row level security;

-- ---------- profiles ----------
create policy rls_profiles_read on public.profiles for select to anon, authenticated
  using (true);
create policy rls_profiles_update_self on public.profiles for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);
create policy rls_profiles_insert_self on public.profiles for insert to authenticated
  with check (auth.uid() = id);

-- ---------- user_roles ----------
create policy rls_user_roles_read_own on public.user_roles for select to authenticated
  using (auth.uid() = user_id);

-- ---------- организации ----------
create policy rls_orgs_read_member on public.organizations for select to authenticated
  using (
    auth.uid() = owner_user_id
    or exists (select 1 from public.organization_members m where m.organization_id = id and m.user_id = auth.uid() and m.status = 'active')
  );
create policy rls_orgs_create_owner on public.organizations for insert to authenticated
  with check (auth.uid() = owner_user_id);

create policy rls_org_branches_read_member on public.organization_branches for select to authenticated
  using (exists (select 1 from public.organization_members m where m.organization_id = organization_id and m.user_id = auth.uid() and m.status = 'active'));
create policy rls_org_members_read on public.organization_members for select to authenticated
  using (user_id = auth.uid() or exists (select 1 from public.organization_members m2 where m2.organization_id = organization_id and m2.user_id = auth.uid() and m2.status = 'active'));

-- ---------- каталог: публичное чтение одобренных; запись — владелец-кондитер ----------
create policy rls_products_read on public.products for select to anon, authenticated
  using (moderation_state = 'approved' and is_active = true or auth.uid() = conditer_id);
create policy rls_products_write_own on public.products for insert to authenticated
  with check (auth.uid() = conditer_id);
create policy rls_products_update_own on public.products for update to authenticated
  using (auth.uid() = conditer_id) with check (auth.uid() = conditer_id);

create policy rls_categories_read on public.categories for select to anon, authenticated using (true);
create policy rls_fillings_read on public.fillings for select to anon, authenticated using (true);
create policy rls_menu_read on public.menu_items for select to anon, authenticated using (true);
create policy rls_product_ratings_read on public.product_ratings for select to anon, authenticated using (true);

create policy rls_reviews_read on public.reviews for select to anon, authenticated
  using (moderation_state = 'approved' or auth.uid() = author_id);
create policy rls_reviews_insert_own on public.reviews for insert to authenticated
  with check (auth.uid() = author_id);

-- ---------- заказы: клиент и кондитер видят свои ----------
create policy rls_orders_read_parties on public.orders for select to authenticated
  using (auth.uid() = client_id or auth.uid() = conditer_id);
create policy rls_orders_insert_client on public.orders for insert to authenticated
  with check (auth.uid() = client_id);
create policy rls_order_items_read_parties on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.client_id = auth.uid() or o.conditer_id = auth.uid())));
create policy rls_order_history_read_parties on public.order_status_history for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.client_id = auth.uid() or o.conditer_id = auth.uid())));

create policy rls_direct_settlements_read_parties on public.direct_settlements for select to authenticated
  using (auth.uid() = payer_id or auth.uid() = payee_id);

-- ---------- рецепты: публичные одобренные; свои — всегда ----------
create policy rls_recipes_read on public.recipes for select to anon, authenticated
  using (moderation_state = 'approved' and is_public = true or auth.uid() = conditer_id);
create policy rls_recipes_insert_own on public.recipes for insert to authenticated
  with check (auth.uid() = conditer_id);
create policy rls_recipes_update_own on public.recipes for update to authenticated
  using (auth.uid() = conditer_id) with check (auth.uid() = conditer_id);
create policy rls_recipe_purchases_read_own on public.recipe_purchases for select to authenticated
  using (auth.uid() = buyer_id or exists (select 1 from public.recipes r where r.id = recipe_id and r.conditer_id = auth.uid()));

-- ---------- лояльность ----------
create policy rls_loyalty_read_own on public.loyalty_accounts for select to authenticated using (auth.uid() = user_id);
create policy rls_loyalty_tx_read_own on public.loyalty_transactions for select to authenticated using (auth.uid() = account_id);

-- ---------- чат ----------
create policy rls_chat_threads_read on public.chat_threads for select to authenticated
  using (auth.uid() = created_by_user_id or auth.uid() = assigned_support_id);
create policy rls_chat_threads_insert on public.chat_threads for insert to authenticated
  with check (auth.uid() = created_by_user_id);
create policy rls_chat_messages_read on public.chat_messages for select to authenticated
  using (exists (select 1 from public.chat_threads t where t.id = thread_id and (t.created_by_user_id = auth.uid() or t.assigned_support_id = auth.uid())));
create policy rls_chat_messages_insert on public.chat_messages for insert to authenticated
  with check (sender_id = auth.uid());

-- ---------- уведомления ----------
create policy rls_notif_pref_read_own on public.notification_preferences for select to authenticated using (auth.uid() = user_id);
create policy rls_notif_pref_write_own on public.notification_preferences for all to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy rls_inapp_read_own on public.in_app_notifications for select to authenticated using (auth.uid() = user_id);
create policy rls_inapp_update_own on public.in_app_notifications for update to authenticated
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------- AI ----------
create policy rls_ai_conversations_own on public.ai_conversations for all to authenticated
  using (auth.uid() = owner_user_id) with check (auth.uid() = owner_user_id);
create policy rls_ai_messages_own on public.ai_messages for all to authenticated
  using (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.owner_user_id = auth.uid()))
  with check (exists (select 1 from public.ai_conversations c where c.id = conversation_id and c.owner_user_id = auth.uid()));

-- ---------- RAG: чтение только по ACL (пространства раздельны) ----------
create policy rls_knowledge_read_public on public.knowledge_documents for select to anon, authenticated
  using (status = 'published' and exists (
    select 1 from public.knowledge_acl a where a.document_id = id
    and a.space in ('public_platform','regulatory')
  ));
create policy rls_knowledge_chunks_read_public on public.knowledge_chunks for select to anon, authenticated
  using (exists (
    select 1 from public.knowledge_documents d
    join public.knowledge_acl a on a.document_id = d.id
    where d.id = document_id and d.status = 'published'
    and a.space in ('public_platform','regulatory')
  ));
create policy rls_knowledge_sources_read on public.knowledge_sources for select to authenticated using (true);
create policy rls_knowledge_acl_read on public.knowledge_acl for select to authenticated using (true);

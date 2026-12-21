-- 20270101000002_fix_proposals_rls.sql
-- Исправление RLS-политик order_proposals по канону платформы (runtime_roles_rls):
-- server-контур conditera_app (член service_role) пропускается безусловной политикой
-- TO service_role; пользовательские политики — только для authenticated (GoTrue-конвенция).
-- Прежняя форма (public + проверка request.jwt.claims) блокировала server-side INSERT (42501).
drop policy if exists rls_service_role_all on public.order_proposals;
drop policy if exists rls_proposals_parties on public.order_proposals;

create policy rls_service_role_all on public.order_proposals for all to service_role
  using (true) with check (true);

create policy rls_proposals_parties on public.order_proposals for select to authenticated
  using (exists (
    select 1 from public.orders o
    where o.id = order_id
      and (o.client_id = auth.uid() or o.conditer_id = auth.uid())
  ));

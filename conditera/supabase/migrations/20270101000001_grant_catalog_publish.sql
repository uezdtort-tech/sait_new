-- 20270101000001_grant_catalog_publish.sql
-- Маркетплейс услуг (§4 п.8): кондитер самостоятельно публикует и снимает с публикации
-- свои карточки. Право catalog.publish ранее было только у роли studio — обычный
-- кондитер не мог опубликовать одобренную модерацией карточку. Выдаётся роли conditer;
-- модерация карточек (approve/hide) остаётся у администратора.
insert into public.role_permissions(role_id, permission_id)
select r.id, p.id
from public.roles r
join public.permissions p on p.slug = 'catalog.publish'
where r.slug = 'conditer'
  and not exists (
    select 1 from public.role_permissions rp
    where rp.role_id = r.id and rp.permission_id = p.id
  );

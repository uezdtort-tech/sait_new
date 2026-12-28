-- §2: роль владельца организации имеет приоритет над записью membership.
-- org_member_role: если пользователь — owner_user_id организации, роль всегда 'owner'
-- (владельца нельзя «понизить» записью membership), иначе — роль активного membership.
create or replace function public.org_member_role(p_org_id uuid, p_user_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.organizations o
                  where o.id = p_org_id and o.owner_user_id = p_user_id)
      then 'owner'
    else (select m.role from public.organization_members m
           where m.organization_id = p_org_id and m.user_id = p_user_id and m.status = 'active')
  end
$$;

-- Ранние membership-записи владельцев: привести роль к 'owner'
update public.organization_members m
   set role = 'owner'
  from public.organizations o
 where o.id = m.organization_id and o.owner_user_id = m.user_id and m.role <> 'owner';

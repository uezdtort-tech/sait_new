-- Исправление машины статусов закупок (re-run of one function)
create or replace function public.purchase_order_transition_allowed(cur text, nxt text) returns boolean as $$
  select exists (
    select 1 from (values
      ('draft','prepared'), ('draft','cancelled'),
      ('prepared','approved'), ('prepared','cancelled'),
      ('approved','sent'), ('approved','cancelled'),
      ('sent','confirmed'), ('sent','partially_received'), ('sent','received'), ('sent','cancelled'),
      ('confirmed','partially_received'), ('confirmed','received'), ('confirmed','cancelled'),
      ('partially_received','received'), ('partially_received','cancelled')
    ) as allowed(c, n)
    where allowed.c = cur and allowed.n = nxt
  )
$$ language sql stable;

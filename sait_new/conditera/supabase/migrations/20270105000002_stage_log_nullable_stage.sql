-- История производства: события могут не привязываться к этапу (замены ингредиентов
-- вне этапа, сервисные события) — stage_id допускает NULL.
alter table public.production_stage_log alter column stage_id drop not null;
insert into public.audit_log(action, target_type, target_id)
values ('production_economics.stage_log_nullable_stage', 'migration', '20270105000002_stage_log_nullable_stage');

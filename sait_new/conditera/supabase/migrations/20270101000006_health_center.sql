-- Health & Development Center: технические сущности самоконтроля Conditera.
-- Отдельная схема health: НЕ дублирует бизнес-данные (заказы/товары/пользователи) и не
-- становится вторым источником бизнес-истины — только факты проверок, находки, задачи,
-- разрешения и аудит агентов. RLS включён; запись из серверного контура (conditera_app,
-- NOBYPASSRLS) — как у остальных технических схем; чтение людей — только администраторы.
create schema if not exists health;

create table if not exists health.runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  trigger text not null check (trigger in ('manual','schedule','ci','post_fix','startup')),
  commit_sha text,
  total int not null default 0,
  passed int not null default 0,
  failed int not null default 0,
  warned int not null default 0,
  skipped int not null default 0,
  duration_ms int not null default 0,
  summary jsonb not null default '{}'::jsonb
);

create table if not exists health.check_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references health.runs(id) on delete cascade,
  check_id text not null,
  group_name text not null,
  status text not null check (status in ('pass','fail','warn','skip','untested')),
  message text,
  duration_ms int not null default 0,
  evidence jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now(),
  commit_sha text
);
create index if not exists idx_check_results_run on health.check_results(run_id);
create index if not exists idx_check_results_check on health.check_results(check_id, checked_at desc);

create table if not exists health.findings (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references health.runs(id) on delete set null,
  check_id text not null,
  module text not null,
  severity text not null check (severity in ('critical','major','minor','info')),
  title text not null,
  impact text not null default '' ,
  repro text not null default '',
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open','triaged','resolved','false_positive')),
  detected_by text not null default 'deterministic',
  detected_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists health.tasks (
  id uuid primary key default gen_random_uuid(),
  finding_id uuid references health.findings(id) on delete set null,
  state text not null default 'detected'
    check (state in ('detected','triaged','planned','awaiting_approval','in_progress','verification','resolved','rejected','blocked')),
  category text not null,
  priority text not null default 'p2' check (priority in ('p1','p2','p3')),
  component text not null,
  description text not null,
  evidence jsonb not null default '{}'::jsonb,
  discovered_by text not null default 'health_check',
  assigned_agent text,
  assigned_model text,
  proposed_fix text,
  change_ref text,
  diff_text text,
  test_result jsonb,
  history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_tasks_state on health.tasks(state);

create table if not exists health.adapter_config (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('local_llm','cloud_llm','agent')),
  name text not null,
  enabled boolean not null default false,
  mode text not null default 'advisory' check (mode in ('advisory','assist')),
  config jsonb not null default '{}'::jsonb,
  last_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  unique (kind, name)
);

create table if not exists health.approvals (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references health.tasks(id) on delete cascade,
  kind text not null check (kind in ('forbidden_op','fix_apply','schema_change')),
  op text not null,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  decision text check (decision in ('granted','denied')),
  reason text
);

create table if not exists health.agent_audit (
  id uuid primary key default gen_random_uuid(),
  ts timestamptz not null default now(),
  actor text not null,
  action text not null,
  task_id uuid references health.tasks(id) on delete set null,
  payload_summary jsonb not null default '{}'::jsonb,
  allowed boolean not null default true
);

-- RLS: чтение/письмо людей — только администраторам (по user_roles через JWT-контекст),
-- серверный контур пишет напрямую (conditera_app NOBYPASSRLS — общее правило платформы).
alter table health.runs enable row level security;
alter table health.check_results enable row level security;
alter table health.findings enable row level security;
alter table health.tasks enable row level security;
alter table health.adapter_config enable row level security;
alter table health.approvals enable row level security;
alter table health.agent_audit enable row level security;

create or replace function health.is_platform_admin() returns boolean language sql stable security definer set search_path = health, public as $$
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.id = ur.role_id
    where ur.user_id = auth.uid() and r.slug = 'admin'
  );
$$;

-- Серверный контур: как у public (см. 20261222000000_runtime_roles_rls.sql) —
-- USAGE + CRUD на таблицы health (NOBYPASSRLS обходит RLS, но не GRANT-права).
grant usage on schema health to conditera_app;
grant select, insert, update, delete on all tables in schema health to conditera_app;
alter default privileges in schema health grant select, insert, update, delete on tables to conditera_app;

do $$
declare t text;
begin
  foreach t in array array['runs','check_results','findings','tasks','adapter_config','approvals','agent_audit'] loop
    execute format('drop policy if exists health_admin_all on health.%I', t);
    execute format('create policy health_admin_all on health.%I for all to authenticated using (health.is_platform_admin()) with check (health.is_platform_admin())', t);
    execute format('drop policy if exists health_service_role_all on health.%I', t);
    execute format('create policy health_service_role_all on health.%I for all to service_role using (true) with check (true)', t);
  end loop;
end $$;

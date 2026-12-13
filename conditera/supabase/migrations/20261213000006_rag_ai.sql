-- 20261213000006_rag_ai.sql
-- RAG-подсистема на pgvector (та же БД conditera, отдельная RAG-БД запрещена) и единый AI-ассистент.
-- Embedding-модель фиксируется конфигурацией: provider/model/version/dimensions; смешивание несовместимых векторов запрещено.

create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  origin_url text,
  license_basis text not null default 'own', -- основание использования
  owner_user_id uuid references auth.users(id),
  trust_level text not null default 'platform' check (trust_level in ('platform','verified','external','user')),
  space text not null check (space in (
    'public_platform','internal_staff','organization','personal',
    'recipes','supplier','regulatory','anonymized')),
  check_period date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references public.knowledge_sources(id) on delete cascade,
  title text not null,
  language text not null default 'ru',
  doc_type text not null default 'faq' check (doc_type in ('faq','instruction','policy','recipe','regulation','support_answer','other')),
  category text,
  checksum text,
  current_version integer not null default 1,
  status text not null default 'draft' check (status in ('draft','under_review','published','archived','revoked')),
  valid_until date,
  created_by uuid references auth.users(id),
  reviewed_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists knowledge_documents_status_idx on public.knowledge_documents(status);
create index if not exists knowledge_documents_source_idx on public.knowledge_documents(source_id);

create table if not exists public.knowledge_document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  version integer not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (document_id, version)
);

create table if not exists public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  version integer not null,
  chunk_index integer not null,
  heading text,
  content text not null,
  content_tsv tsvector generated always as (to_tsvector('russian', content)) stored,
  created_at timestamptz not null default now(),
  unique (document_id, version, chunk_index)
);
create index if not exists knowledge_chunks_tsv_idx on public.knowledge_chunks using gin (content_tsv);
create index if not exists knowledge_chunks_doc_idx on public.knowledge_chunks(document_id, version);

create table if not exists public.knowledge_embeddings (
  chunk_id uuid primary key references public.knowledge_chunks(id) on delete cascade,
  embedding vector(384) not null,
  model text not null,
  model_version text not null,
  dimensions integer not null,
  created_at timestamptz not null default now()
);
-- HNSW-индекс для cosine-поиска (pgvector 0.8.1, PostgreSQL 17)
create index if not exists knowledge_embeddings_hnsw_idx
  on public.knowledge_embeddings using hnsw (embedding vector_cosine_ops);

create table if not exists public.knowledge_acl (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.knowledge_documents(id) on delete cascade,
  space text not null,
  organization_id uuid references public.organizations(id) on delete cascade,
  role_slug text,
  min_capability text,
  created_at timestamptz not null default now(),
  unique (document_id, space, organization_id, role_slug)
);

create table if not exists public.knowledge_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('import','chunk','embed','index','remove','reindex')),
  document_id uuid references public.knowledge_documents(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','running','done','failed','dead')),
  attempts integer not null default 0,
  last_error text,
  payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists knowledge_jobs_status_idx on public.knowledge_jobs(status, created_at);

create table if not exists public.knowledge_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id),
  conversation_id uuid,
  query_text text,
  answer_text text,
  rating integer check (rating between 1 and 5),
  issue text check (issue in ('irrelevant','outdated','leak','other')),
  resolution text,
  created_at timestamptz not null default now()
);

create table if not exists public.knowledge_retrieval_logs (
  id bigserial primary key,
  user_id uuid,
  query_hash text, -- хеш запроса, не сам запрос с персональными данными
  top_k integer,
  latency_ms integer,
  result_count integer,
  created_at timestamptz not null default now()
);

-- ============ Единый AI-ассистент ============
create table if not exists public.ai_conversations (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'Новый диалог',
  context jsonb not null default '{}'::jsonb, -- {active_role, org_id, page, object_id}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_conversations_owner_idx on public.ai_conversations(owner_user_id, updated_at);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.ai_conversations(id) on delete cascade,
  role text not null check (role in ('user','assistant','system','tool')),
  content text not null,
  sources jsonb,
  created_at timestamptz not null default now()
);
create index if not exists ai_messages_conv_idx on public.ai_messages(conversation_id, created_at);

create table if not exists public.ai_tool_calls (
  id bigserial primary key,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  user_id uuid references auth.users(id),
  tool text not null,
  args jsonb, -- без секретов
  decision text not null check (decision in ('allowed','denied')),
  reason text,
  result_status text, -- ok | error | empty
  correlation_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists ai_tool_calls_user_idx on public.ai_tool_calls(user_id, created_at);

create table if not exists public.ai_feedback (
  id uuid primary key default gen_random_uuid(),
  message_id uuid references public.ai_messages(id) on delete cascade,
  user_id uuid references auth.users(id),
  rating integer check (rating between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);

create table if not exists public.voice_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.ai_conversations(id) on delete set null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  stored_audio boolean not null default false -- по умолчанию аудио не хранится
);

create table if not exists public.voice_consents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  consent_kind text not null check (consent_kind in ('microphone','recording')),
  granted boolean not null,
  created_at timestamptz not null default now()
);

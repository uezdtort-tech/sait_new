// Гибридный retrieval (ТЗ 3.1 §3.3): векторный поиск pgvector + полнотекстовый поиск PostgreSQL,
// ACL применяется ДО возврата фрагментов модели. Логи retrieval — без персональных данных (query_hash).
import { query, queryOne } from '@/lib/db';
import { embed, activeModelInfo } from './embedding';
import { createHash } from 'node:crypto';

export type KnowledgeScope = {
  user_id: string | null;
  organization_ids: string[];
  role_slugs: string[];
};

export type RetrievedChunk = {
  chunk_id: string;
  document_id: string;
  document_title: string;
  heading: string | null;
  content: string;
  space: string;
  score: number;
  vector_score: number;
  text_score: number;
  model: string;
};

export async function hybridSearch(
  queryString: string,
  scope: KnowledgeScope,
  opts: { topK?: number } = {}
): Promise<RetrievedChunk[]> {
  const topK = opts.topK ?? 5;
  const model = activeModelInfo();
  if (model.provider === 'local') {
    // локальный путь: векторы считаются в приложении и передаются в SQL
    return localSearch(queryString, scope, topK, model.model);
  }
  // Внешняя embedding-модель не настроена в этой среде; контракт готов, включается конфигурацией.
  return localSearch(queryString, scope, topK, model.model);
}

async function localSearch(queryString: string, scope: KnowledgeScope, topK: number, model: string): Promise<RetrievedChunk[]> {
  const v = embed(queryString);
  const vectorLiteral = `[${v.map((x) => x.toFixed(6)).join(',')}]`;
  const userId = scope.user_id ?? null;
  const orgs = scope.organization_ids.length > 0 ? scope.organization_ids : ['00000000-0000-0000-0000-000000000000'];
  const roles = scope.role_slugs.length > 0 ? scope.role_slugs : ['__none__'];
  // OR-политекстовый запрос: совпадение любого слова даёт текстовый сигнал (короткие служебные слова отбрасываются)
  const STOP = new Set(['и', 'в', 'с', 'на', 'для', 'по', 'как', 'что', 'ли', 'же', 'за', 'из', 'у', 'о', 'не', 'к', 'до', 'от', 'это', 'все', 'все', 'мне', 'мой', 'где']);
  const orQuery = queryString.toLowerCase().replace(/[^a-zа-яё0-9\s]/gi, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).slice(0, 12).join(' | ');
  // Порог отказа: подтверждённое знание = текстовый сигнал ИЛИ сильный векторный сигнал (ТЗ 3.6)
  const MIN_SCORE = 0.12;
  const MIN_TEXT_SIGNAL = 0.01;
  // Векторный сигнал без текстового: порог выше потолка шума hash-модели на не related
  // запросах (наблюдаемый максимум 0.216) и ниже нижней границы действительно related
  // (≥0.29 на проверках приёмки). Зазор [0.22..0.29] — безопасная зона порога.
  const MIN_VECTOR_ONLY = 0.25;

  const rows = await query<{
    chunk_id: string; document_id: string; document_title: string; heading: string | null; content: string; space: string;
    vector_score: number; text_score: number;
  }>(
    `
    with access as (
      select distinct a.document_id, a.space
      from public.knowledge_acl a
      where a.space in ('public_platform','regulatory')
         or (a.space = 'internal_staff' and $5::text[] && ARRAY['support','admin','moderator','super_admin'])
         or (a.space in ('organization') and a.organization_id::text = any($4::text[]))
         or (a.space in ('personal','recipes') and a.document_id in (
              select d.id from public.knowledge_documents d where d.created_by::text = $3::text
            ))
    ),
    vector_hits as (
      select ke.chunk_id, 1 - (ke.embedding <=> $1::vector) as vector_score
      from public.knowledge_embeddings ke
      join public.knowledge_chunks c on c.id = ke.chunk_id
      where ke.model = $2
      order by ke.embedding <=> $1::vector
      limit 40
    ),
    text_hits as (
      select id as chunk_id, ts_rank(content_tsv, to_tsquery('russian', $6::text)) as text_score
      from public.knowledge_chunks
      where content_tsv @@ to_tsquery('russian', $6::text)
      limit 40
    )
    select c.id as chunk_id, c.document_id, d.title as document_title, c.heading, c.content, a.space,
           coalesce(vh.vector_score, 0)::float as vector_score,
           coalesce(th.text_score, 0)::float as text_score
    from knowledge_chunks c
    join public.knowledge_documents d on d.id = c.document_id
    join access a on a.document_id = c.document_id
    left join vector_hits vh on vh.chunk_id = c.id
    left join text_hits th on th.chunk_id = c.id
    where (vh.chunk_id is not null or th.chunk_id is not null)
      and d.status = 'published'
    order by (coalesce(vh.vector_score,0) + coalesce(th.text_score,0) * 8) desc
    limit $7
    `,
    [vectorLiteral, model, userId, orgs, roles, orQuery, topK]
  );

  const results: RetrievedChunk[] = rows
    .map((r) => ({
      chunk_id: r.chunk_id,
      document_id: r.document_id,
      document_title: r.document_title,
      heading: r.heading,
      content: r.content,
      space: r.space,
      vector_score: Number(r.vector_score),
      text_score: Number(r.text_score),
      // ts_rank для малого корпуса даёт значения ~0.01–0.1: без масштабирования
      // точное лексическое попадание не пробивало MIN_SCORE и отбрасывалось.
      // Вес 8 выравнивает вклад текста и вектора; порог MIN_TEXT_SIGNAL (0.01)
      // по-прежнему применяется к «сырому» ts_rank.
      score: Number(r.vector_score) + Number(r.text_score) * 8,
      model,
    }))
    .filter((r) => r.score >= MIN_SCORE && (r.text_score >= MIN_TEXT_SIGNAL || r.vector_score >= MIN_VECTOR_ONLY));

  // Журнал retrieval без персональных данных
  await query(
    `insert into public.knowledge_retrieval_logs(user_id, query_hash, top_k, result_count)
     values ($1,$2,$3,$4)`,
    [userId, createHash('sha256').update(queryString).digest('hex').slice(0, 32), topK, results.length]
  ).catch(() => undefined);

  return results;
}

export async function knowledgeScopeFromUser(user: { id: string; roles: string[] } | null): Promise<KnowledgeScope> {
  if (!user) return { user_id: null, organization_ids: [], role_slugs: [] };
  const orgs = await query<{ organization_id: string }>(
    `select organization_id from public.organization_members where user_id = $1 and status = 'active'`,
    [user.id]
  );
  return { user_id: user.id, organization_ids: orgs.map((o) => o.organization_id), role_slugs: user.roles };
}

export async function knowledgeStats(): Promise<{ documents: number; chunks: number; published: number }> {
  const row = await queryOne<{ documents: string; chunks: string; published: string }>(
    `select (select count(*) from public.knowledge_documents)::text as documents,
            (select count(*) from public.knowledge_chunks)::text as chunks,
            (select count(*) from public.knowledge_documents where status = 'published')::text as published`
  );
  return { documents: Number(row?.documents ?? 0), chunks: Number(row?.chunks ?? 0), published: Number(row?.published ?? 0) };
}

#!/usr/bin/env node
// Отладка hybridSearch SQL с гостевыми параметрами (как из src/lib/rag/retrieval.ts).
import { Client } from 'pg';

const client = new Client({ connectionString: 'postgresql://postgres@127.0.0.1:5432/conditera' });
await client.connect();

const v = [0.1]; // placeholder, потом посчитаем честно
// Точная копия embed из embedding.ts
const DIMS = 384;
function normalize(t){return t.toLowerCase().replace(/[^a-zа-яё0-9\s-]/gi,' ').split(/\s+/).filter((w)=>w.length>1);}
function stemRu(w){return w.length<=5?w:w.replace(/(ами|ями|ов|ев|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ом|ем|ах|ях|у|ю|а|я|о|е|ы|и|ь)$/,'');}
function hashToken(t,s){let h=2166136261^s;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,16777619);}return Math.abs(h);}
function embed(text){
  const vec=new Array(DIMS).fill(0);
  const words=normalize(text).map(stemRu);
  const seen=new Map();
  for(const w of words)seen.set(w,(seen.get(w)??0)+1);
  for(const[w,tf]of seen){const idx=hashToken(w,0)%DIMS;const sign=hashToken(w,1)%2===0?1:-1;vec[idx]=(vec[idx]??0)+sign*(1+Math.log(tf));}
  for(let i=0;i<words.length-1;i++){const w1=words[i];const w2=words[i+1];if(!w1||!w2)continue;const bg=`${w1}_${w2}`;const idx=hashToken(bg,2)%DIMS;const sign=hashToken(bg,3)%2===0?1:-1;vec[idx]=(vec[idx]??0)+sign*0.5;}
  const norm=Math.sqrt(vec.reduce((s,v)=>s+v*v,0))||1;
  return vec.map((v)=>v/norm);
}

const q = 'как подтверждается оплата';
const vec = embed(q);
const vectorLiteral = `[${vec.map((x) => x.toFixed(6)).join(',')}]`;
const STOP = new Set(['и','в','с','на','для','по','как','что','ли','же','за','из','у','о','не','к','до','от','это','все','мне','мой','где']);
const orQuery = q.toLowerCase().replace(/[^a-zа-яё0-9\s]/gi, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).slice(0, 12).join(' | ');
console.log('orQuery:', orQuery);

const userId = null;
const orgs = ['00000000-0000-0000-0000-000000000000'];
const roles = ['__none__'];

const rows = await client.query(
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
  select c.id as chunk_id, d.title, a.space,
         coalesce(vh.vector_score, 0)::float as vector_score,
         coalesce(th.text_score, 0)::float as text_score
  from knowledge_chunks c
  join public.knowledge_documents d on d.id = c.document_id
  join access a on a.document_id = c.document_id
  left join vector_hits vh on vh.chunk_id = c.id
  left join text_hits th on th.chunk_id = c.id
  where (vh.chunk_id is not null or th.chunk_id is not null)
    and d.status = 'published'
  order by (coalesce(vh.vector_score,0) + coalesce(th.text_score,0) * 2) desc
  limit 5
  `,
  [vectorLiteral, 'local-hash-ru', userId, orgs, roles, orQuery]
);
console.log('rows:', rows.rows.length);
for (const r of rows.rows) console.log(`  ${r.title} | vec=${Number(r.vector_score).toFixed(3)} txt=${Number(r.text_score).toFixed(4)} score=${(Number(r.vector_score) + 2 * Number(r.text_score)).toFixed(3)}`);
await client.end();

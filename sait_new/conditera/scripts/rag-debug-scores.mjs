// Отладочный прогон гибридного поиска без приложения: печатает vector/text score по чанкам.
// Копия алгоритма embed() из src/lib/rag/embedding.ts — расхождение исключено.
// Usage: node scripts/rag-debug-scores.mjs "запрос 1" "запрос 2"
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const env = {};
for (const line of readFileSync(resolve(import.meta.dirname, '..', '.env.local'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}
const DIMS = 384;
// Точная копия алгоритма src/lib/rag/embedding.ts (модель local-hash-ru/v1)
function hashToken(token, salt) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
function stemRu(word) {
  if (word.length <= 5) return word;
  return word
    .replace(/(ся|сь)$/, '')
    .replace(/(ет|ит|ат|ят|ла|ло|ли|л)$/, '')
    .replace(/(ами|ями|ов|ев|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ом|ем|ах|ях|у|ю|а|я|о|е|ы|и|ь)$/, '');
}
function embed(text) {
  const vec = new Array(DIMS).fill(0);
  const words = text.toLowerCase().replace(/[^a-zа-яё0-9\s-]/gi, ' ').split(/\s+/).filter((w) => w.length > 1).map(stemRu);
  const seen = new Map();
  for (const w of words) seen.set(w, (seen.get(w) ?? 0) + 1);
  for (const [w, tf] of seen) {
    const idx = hashToken(w, 0) % DIMS;
    const sign = hashToken(w, 1) % 2 === 0 ? 1 : -1;
    vec[idx] += sign * (1 + Math.log(tf));
  }
  for (let i = 0; i < words.length - 1; i++) {
    const w1 = words[i];
    const w2 = words[i + 1];
    if (!w1 || !w2) continue;
    const bg = `${w1}_${w2}`;
    const idx = hashToken(bg, 2) % DIMS;
    const sign = hashToken(bg, 3) % 2 === 0 ? 1 : -1;
    vec[idx] += sign * 0.5;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}
const STOP = new Set(['и', 'в', 'с', 'на', 'для', 'по', 'как', 'что', 'ли', 'же', 'за', 'из', 'у', 'о', 'не', 'к', 'до', 'от', 'это', 'все', 'мне', 'мой', 'где']);
const orQuery = (q) => q.toLowerCase().replace(/[^a-zа-яё0-9\s]/gi, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)).slice(0, 12).join(' | ');

const c = new Client({ connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
await c.connect();
for (const q of process.argv.slice(2)) {
  const v = embed(q);
  const vl = '[' + v.map((x) => x.toFixed(6)).join(',') + ']';
  const oq = orQuery(q);
  const r = await c.query(
    `with vh as (select ke.chunk_id, 1 - (ke.embedding <=> $1::vector) vs from public.knowledge_embeddings ke where ke.model = 'local-hash-ru' order by ke.embedding <=> $1::vector limit 40),
     th as (select id cid, ts_rank(content_tsv, to_tsquery('russian', $2)) ts from public.knowledge_chunks where content_tsv @@ to_tsquery('russian', $2) limit 40)
     select d.title, coalesce(vh.vs,0) v, coalesce(th.ts,0) t
     from public.knowledge_chunks c join public.knowledge_documents d on d.id = c.document_id
     left join vh on vh.chunk_id = c.id left join th on th.cid = c.id
     where d.status='published' and (vh.chunk_id is not null or th.cid is not null)
     order by (coalesce(vh.vs,0) + coalesce(th.ts,0) * 8) desc limit 6`,
    [vl, oq]
  );
  console.log('Q:', q, ' orQuery:', oq);
  console.log(r.rows.map((x) => `  v=${Number(x.v).toFixed(3)} t=${Number(x.t).toFixed(4)} score=${(Number(x.v) + Number(x.t) * 8).toFixed(3)} | ${x.title}`).join('\n'));
}
await c.end();

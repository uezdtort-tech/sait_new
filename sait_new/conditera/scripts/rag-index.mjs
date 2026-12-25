#!/usr/bin/env node
// Индексация RAG: embeddings для всех чанков (локальная детерминированная модель dev-среды).
// Идемпотентно: пересоздаёт embeddings только для чанков, у которых нет вектора текущей модели.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { createRequire } from 'node:module';

const ROOT = resolve(import.meta.dirname, '..');
// Локальная модель — та же функция, что и в src/lib/rag/embedding.ts (единый источник)
const require2 = createRequire(resolve(ROOT, 'package.json'));
// компиляция ts не нужна: воспроизводим алгоритм через tsx? Нет — повторяем его в JS (версия зафиксирована v1)
const env = {};
const envPath = resolve(ROOT, '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
}

const DIMS = 384;
function normalize(text) {
  return text.toLowerCase().replace(/[^a-zа-яё0-9\s-]/gi, ' ').split(/\s+/).filter((w) => w.length > 1);
}
function stemRu(word) {
  if (word.length <= 5) return word;
  return word.replace(/(ами|ями|ов|ев|ей|ой|ый|ий|ая|яя|ое|ее|ые|ие|ом|ем|ах|ях|у|ю|а|я|о|е|ы|и|ь)$/, '');
}
function hashToken(token, salt) {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}
function embed(text) {
  const vec = new Array(DIMS).fill(0);
  const words = normalize(text).map(stemRu);
  const seen = new Map();
  for (const w of words) seen.set(w, (seen.get(w) ?? 0) + 1);
  for (const [w, tf] of seen) {
    const idx = hashToken(w, 0) % DIMS;
    const sign = hashToken(w, 1) % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * (1 + Math.log(tf));
  }
  for (let i = 0; i < words.length - 1; i++) {
    const w1 = words[i]; const w2 = words[i + 1];
    if (!w1 || !w2) continue;
    const bg = `${w1}_${w2}`;
    const idx = hashToken(bg, 2) % DIMS;
    const sign = hashToken(bg, 3) % 2 === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * 0.5;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

const MODEL = 'local-hash-ru';
const VERSION = 'v1';

const client = new Client({ connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}` });
await client.connect();

// --all: полная переиндексация модели (контент чанков мог измениться под тем же chunk_id)
if (process.argv.includes('--all')) {
  await client.query(`delete from public.knowledge_embeddings where model = $1`, [MODEL]);
  console.log('[rag-index] --all: предыдущие векторы модели удалены');
}

const chunks = await client.query(
  `select c.id, c.content from public.knowledge_chunks c
   left join public.knowledge_embeddings e on e.chunk_id = c.id and e.model = $1
   where e.chunk_id is null`,
  [MODEL]
);
let indexed = 0;
for (const c of chunks.rows) {
  const v = embed(c.content);
  await client.query(
    `insert into public.knowledge_embeddings(chunk_id, embedding, model, model_version, dimensions)
     values ($1,$2::vector,$3,$4,$5)
     on conflict (chunk_id) do update set embedding = excluded.embedding, model = excluded.model, model_version = excluded.model_version`,
    [c.id, `[${v.map((x) => x.toFixed(6)).join(',')}]`, MODEL, VERSION, DIMS]
  );
  indexed++;
}
const total = await client.query(`select count(*)::int as n from public.knowledge_embeddings where model = $1`, [MODEL]);
console.log(`[rag-index] проиндексировано: ${indexed}, всего векторов модели ${MODEL}/${VERSION}: ${total.rows[0].n}`);
await client.end();

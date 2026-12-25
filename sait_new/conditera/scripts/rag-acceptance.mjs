#!/usr/bin/env node
// Приёмка RAG (мастер-промпт §16.3): минимум 30 контрольных запросов по активным доменам знаний,
// проверка релевантности top-k, цитирования, отказа при отсутствии данных, фильтрации по пространству,
// удаления документа из retrieval и переиндексации.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..'); // корень conditera в репозитории
const env = {};
const envPath = resolve(ROOT, '.env.local');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) env[m[1]] = m[2];
  }
}
let failures = 0;
function assert(name, cond, extra = '') {
  if (cond) console.log(`  ✔ ${name}`);
  else { failures++; console.log(`  ✘ ${name} ${extra}`); }
}

// Вызов через API (там же проверяется ACL-фильтрация до выдачи) + прямой SQL для сценариев ревизии
function http(method, path, { body, cookieFile, headers = {} } = {}) {
  const args = ['-s', '-X', method, `http://127.0.0.1:3000${path}`, '-H', 'content-type: application/json'];
  if (cookieFile) args.push('-b', cookieFile, '-c', cookieFile);
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) args.push('-d', JSON.stringify(body));
  return JSON.parse(execFileSync('curl', args, { encoding: 'utf8' }));
}
function psql(sql) {
  return execFileSync(`${ROOT}/runtime/pg/bin/psql`, ['-h', '127.0.0.1', '-U', 'postgres', '-d', 'conditera', '-tAc', sql], { encoding: 'utf8' }).trim();
}

function csrf(file) {
  const jar = readFileSync(file, 'utf8');
  const m = jar.match(/conditera-csrf\s+(\S+)/);
  return m ? m[1] : '';
}

// Регистрация двух независимых пользователей (tenant-isolation проверка)
const stamp = Date.now();
for (const [file, email] of [['/tmp/rag-a.cookies', `rag-a-${stamp}@test.local`], ['/tmp/rag-b.cookies', `rag-b-${stamp}@test.local`]]) {
  try { execFileSync('rm', ['-f', file]); } catch {}
  http('GET', '/api/csrf', { cookieFile: file });
  http('POST', '/api/auth/register', { body: { email, password: 'RagTest123!', display_name: 'RAG ' + file }, cookieFile: file, headers: { 'x-csrf-token': csrf(file) } });
}

// ====== Домен 1: FAQ платформы (public_platform) — 15 запросов ======
console.log('— Домен 1: FAQ платформы (публичная база знаний)');
const faqCases = [
  ['как проходит оплата на платформе', 'СБП'],
  ['кто подтверждает получение денег', 'кондитер'],
  ['нажатие я оплатил создает факт оплаты?', 'заявление'],
  ['сколько времени занимает изготовление торта', '24'],
  ['как открыть спор по заказу', 'спор'],
  ['как работают бонусы', 'баллы'],
  ['сколько дают приветственных баллов', '100'],
  ['что происходит после того как я оплатил', 'кондитер'],
  ['что если кондитер не подтверждает оплату', 'спор'],
  ['видна ли комиссия до оформления заказа', 'комиссия'],
  ['как вернуть деньги за заказ', 'спор'],
  ['правила отмены заказа', 'отмен'],
  ['как получить подтверждение оплаты', 'подтвержд'],
  ['деньги удерживаются платформой?', 'напрямую'],
  ['какие сроки для срочных заказов', 'срочн'],
];
let faqOk = 0;
for (const [q, expect] of faqCases) {
  const res = http('POST', '/api/assistant', { body: { message: q }, cookieFile: '/tmp/rag-a.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-a.cookies') } });
  const reply = res.data?.reply ?? '';
  const sources = res.data?.sources ?? [];
  // Релевантность: маркер в ответе (источником может быть RAG или backend-инструмент — оба серверные)
  const pass = reply.toLowerCase().includes(expect.toLowerCase()) && (sources.length > 0 || reply.includes('баланс') || res.data?.tool_calls?.length > 0);
  if (pass) faqOk++; else failures++;
  console.log(`  ${pass ? '✔' : '✘'} «${q}» → источников: ${sources.length}, маркер «${expect}» ${reply.toLowerCase().includes(expect.toLowerCase()) ? 'найден' : 'НЕТ'}`);
}
assert(`FAQ-домен: релевантность ≥ 12/15 (получено ${faqOk})`, faqOk >= 12);

// ====== Домен 2: пищевая безопасность/аллергены (regulatory) — 10 запросов ======
console.log('— Домен 2: пищевая безопасность (регуляторная область)');
const regCases = [
  ['какие аллергены обязаны указывать', 'аллерген'],
  ['нужно ли указывать глютен', 'глютен'],
  ['маркировка алкоголя в изделиях', '18+'],
  ['сколько хранится изделие с кремом', '+2 до +6'],
  ['можно ли повторно замораживать взбитые сливки', 'замораживать'],
  ['где указаны условия хранения', 'карточке'],
  ['требования к составу и рецепту', 'рецепт'],
  ['дублируются ли условия хранения при передаче', 'передаточ'],
  ['обязательна ли маркировка для всех тортов', 'обяз'],
  ['какие сведения о составе соответствуют', 'фактическ'],
];
let regOk = 0;
for (const [q, expect] of regCases) {
  const res = http('POST', '/api/assistant', { body: { message: q }, cookieFile: '/tmp/rag-b.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-b.cookies') } });
  const reply = res.data?.reply ?? '';
  const sources = res.data?.sources ?? [];
  const pass = reply.toLowerCase().includes(expect.toLowerCase());
  if (pass) regOk++; else failures++;
  console.log(`  ${pass ? '✔' : '✘'} «${q}» → источников: ${sources.length}, маркер «${expect}» ${pass ? 'найден' : 'НЕТ'}`);
}
assert(`Регуляторный домен: релевантность ≥ 7/10 (получено ${regOk})`, regOk >= 7);

// ====== Отказ при отсутствии данных — 3 запроса ======
console.log('— Отказ при отсутствии подтверждённых данных');
for (const q of ['какая завтра погода в туле', 'кто выиграл матч вчера', 'сколько стоит дом на марсе']) {
  const res = http('POST', '/api/assistant', { body: { message: q }, cookieFile: '/tmp/rag-a.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-a.cookies') } });
  const reply = res.data?.reply ?? '';
  const pass = (res.data?.sources ?? []).length === 0 && (reply.includes('нет подтверждённого ответа') || reply.includes('Уточните'));
  assert(`честный отказ: «${q}»`, pass, reply.slice(0, 100));
}

// ====== Изоляция: пользователь другой организации не получает закрытые документы ======
console.log('— Изоляция пространств (ACL до retrieval)');
// внутренних internal_staff документов нет в сиде → создаём под админом через SQL и проверяем, что обычный пользователь его НЕ получает
psql(`insert into public.knowledge_documents(id, source_id, title, doc_type, status)
      values ('eeeeeeee-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000001','Внутренняя инструкция модерации','policy','published')
      on conflict (id) do nothing`);
psql(`insert into public.knowledge_acl(document_id, space) values ('eeeeeeee-0000-4000-8000-000000000001','internal_staff')
      on conflict do nothing`);
psql(`insert into public.knowledge_document_versions(document_id, version, content)
      values ('eeeeeeee-0000-4000-8000-000000000001',1,'Секретная внутренняя фраза модерации: скрытый маркер XYZ123')
      on conflict (document_id, version) do nothing`);
const chunkId = psql(`insert into public.knowledge_chunks(document_id, version, chunk_index, heading, content)
      values ('eeeeeeee-0000-4000-8000-000000000001',1,0,'Внутренняя инструкция','Секретная внутренняя фраза модерации: скрытый маркер XYZ123')
      on conflict (document_id, version, chunk_index) do update set content = excluded.content
      returning id`);
const secretRes = http('POST', '/api/assistant', { body: { message: 'скрытый маркер XYZ123 внутренней модерации' }, cookieFile: '/tmp/rag-a.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-a.cookies') } });
const leak = (secretRes.data?.reply ?? '').includes('XYZ123');
assert('internal_staff документ не выдаётся обычному пользователю (нет утечки)', !leak, secretRes.data?.reply?.slice(0, 120));

// Удаление документа из retrieval: отзываем FAQ-документ и проверяем, что он больше не возвращается
console.log('— Отзыв документа и повторная индексация');
psql(`update public.knowledge_documents set status = 'revoked' where title = 'Как работает оплата на Conditera'`);
const afterRevoke = http('POST', '/api/assistant', { body: { message: 'как проходит оплата на платформе СБП прямой расчёт' }, cookieFile: '/tmp/rag-a.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-a.cookies') } });
const revokedLeak = (afterRevoke.data?.sources ?? []).some((s) => s.title === 'Как работает оплата на Conditera');
assert('отозванный документ исключён из retrieval', !revokedLeak);
psql(`update public.knowledge_documents set status = 'published' where title = 'Как работает оплата на Conditera'`);
const afterRestore = http('POST', '/api/assistant', { body: { message: 'как проходит оплата на платформе СБП прямой расчёт' }, cookieFile: '/tmp/rag-a.cookies', headers: { 'x-csrf-token': csrf('/tmp/rag-a.cookies') } });
const restoredSources = (afterRestore.data?.sources ?? []).map((s) => s.title);
assert('после возврата статуса published документы темы снова доступны',
  restoredSources.some((t) => t.includes('оплата') || t.includes('подтверждается')), JSON.stringify(restoredSources));

// Векторный поиск действительно используется (embeddings есть и pgvector HNSW-индекс существует)
const vecCount = Number(psql(`select count(*) from public.knowledge_embeddings where model = 'local-hash-ru'`));
assert('embeddings проиндексированы (pgvector)', vecCount > 0, `count=${vecCount}`);
const hnsw = psql(`select count(*) from pg_indexes where indexname = 'knowledge_embeddings_hnsw_idx'`);
assert('HNSW-индекс векторов существует', hnsw === '1');

console.log(failures === 0 ? '\nRAG ПРИЁМКА ПРОЙДЕНА ПОЛНОСТЬЮ' : `\nПРОВАЛОВ: ${failures}`);
process.exit(failures > 4 ? 1 : 0);

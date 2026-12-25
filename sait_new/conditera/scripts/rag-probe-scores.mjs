#!/usr/bin/env node
// Замер оценок гибридного поиска для калибровки порога отказа.
import { Client } from 'pg';
import { createRequire } from 'node:module';

const require2 = createRequire('/home/z/my-project/conditera/package.json');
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

const client = new Client({ connectionString: 'postgresql://postgres@127.0.0.1:5432/conditera' });
await client.connect();

const QUERIES = [
  'как проходит оплата на платформе',
  'кто подтверждает получение денег',
  'какие аллергены обязаны указывать',
  'сколько хранится изделие с кремом',
  'какая завтра погода в туле',
  'кто выиграл матч вчера',
  'сколько стоит дом на марсе',
  'курс доллара сегодня',
];

for (const q of QUERIES) {
  const v = embed(q);
  const lit = `[${v.map((x) => x.toFixed(6)).join(',')}]`;
  const r = await client.query(
    `with vh as (
       select ke.chunk_id, 1 - (ke.embedding <=> $1::vector) as vector_score
       from public.knowledge_embeddings ke
       order by ke.embedding <=> $1::vector limit 3
     )
     select c.id, d.title, vh.vector_score,
            ts_rank(c.content_tsv, plainto_tsquery('russian', $2::text)) as text_score,
            (vh.vector_score + ts_rank(c.content_tsv, plainto_tsquery('russian', $2::text)) * 2) as score
     from vh join public.knowledge_chunks c on c.id = vh.chunk_id
     join public.knowledge_documents d on d.id = c.document_id
     order by score desc limit 1`,
    [lit, q]
  );
  const row = r.rows[0];
  console.log(`${q.padEnd(45)} → ${row ? `${row.title.slice(0, 30).padEnd(32)} vec=${Number(row.vector_score).toFixed(3)} txt=${Number(row.text_score).toFixed(4)} score=${Number(row.score).toFixed(3)}` : 'нет хитов'}`);
}
await client.end();

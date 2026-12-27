// Диагностика: последние cake_projects и их статусы (почему инбокс пуст)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const envF = resolve('services/.env.local');
const envL = resolve('.env.local');
const parse = (p) => { try { const t = readFileSync(p, 'utf8'); return Object.fromEntries(t.split('\n').filter(l => l.includes('=') && !l.startsWith('#')).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])); } catch { return {}; } };
const env = { ...parse(envL), ...parse(envF), ...process.env };
const c = new Client({ host: env.PGHOST || '127.0.0.1', port: +(env.PGPORT || 5432), user: env.PGUSER || 'postgres', password: env.PGPASSWORD, database: env.PGDATABASE || 'conditera' });
await c.connect();
const r = await c.query("select occasion, status, city, to_char(created_at, 'DD.MM HH24:MI') t from public.cake_projects order by created_at desc limit 8");
console.log(JSON.stringify(r.rows, null, 0));
const st = await c.query("select status, count(*) from public.cake_projects group by status");
console.log('by status:', JSON.stringify(st.rows));
await c.end();

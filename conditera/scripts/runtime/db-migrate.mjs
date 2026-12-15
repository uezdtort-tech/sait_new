#!/usr/bin/env node
// Применение Supabase CLI migrations к БД conditera.
// supabase/migrations — единственный канонический источник схемы. Файлы применяются в порядке
// нумерации, каждый в одной транзакции, версия регистрируется в supabase_migrations.schema_migrations.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { Client } from 'pg';
import { dbConfig } from './env.mjs';

const cfg = dbConfig();
const DIR = resolve(import.meta.dirname, '..', '..', 'supabase', 'migrations');

const client = new Client({ connectionString: cfg.connectionString });
await client.connect();

await client.query(`create schema if not exists supabase_migrations`);
await client.query(`create table if not exists supabase_migrations.schema_migrations (
  version text primary key,
  statements text[],
  name text
)`);

const applied = new Set((await client.query('select version from supabase_migrations.schema_migrations')).rows.map(r => r.version));
const files = readdirSync(DIR).filter(f => /^\d{14}_.+\.sql$/.test(f)).sort();
let appliedCount = 0;

for (const f of files) {
  const version = f.slice(0, 14);
  if (applied.has(version)) continue;
  const sql = readFileSync(resolve(DIR, f), 'utf8');
  await client.query('begin');
  try {
    await client.query(sql);
    await client.query('insert into supabase_migrations.schema_migrations(version, statements, name) values ($1, $2, $3)', [version, [sql], f]);
    await client.query('commit');
    appliedCount++;
    console.log(`[migrate] применена ${f}`);
  } catch (e) {
    await client.query('rollback');
    console.error(`[migrate] ОШИБКА в ${f}: ${e.message}`);
    process.exit(1);
  }
}

if (appliedCount === 0) console.log('[migrate] схема актуальна, новых миграций нет');
await client.end();

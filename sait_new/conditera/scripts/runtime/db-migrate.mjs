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

// Контур миграций: conditera_migrator (не суперпользователь), если роль уже создана миграцией 20261222.
// На самом первом прогоне (роль ещё нет) — fallback на административного пользователя bootstrap.
async function connectMigrator() {
  // Docker/staging-контур: CONDITERA_MIGRATE_DB_PASSWORD задан (compose передаёт его в app),
  // роль conditera_migrator создаёт initdb (docker/initdb/01-runtime-roles.sh). Подключаемся
  // сразу под мигратором: пароль суперпользователя postgres в app-контейнер не передаётся
  // (security-минимум), поэтому прежний безусловный admin-пробив в Docker падал бы на auth.
  if (process.env.CONDITERA_MIGRATE_DB_PASSWORD) {
    try {
      const migrator = new Client({
        host: cfg.host, port: cfg.port, user: 'conditera_migrator',
        password: process.env.CONDITERA_MIGRATE_DB_PASSWORD, database: cfg.database,
      });
      await migrator.connect();
      console.log('[migrate] контур: conditera_migrator (по CONDITERA_MIGRATE_DB_PASSWORD)');
      return migrator;
    } catch (e) {
      // Роль ещё не создана (host-контур с паролем, но без initdb) — fallback на админа ниже.
      console.log(`[migrate] conditera_migrator недоступен (${e.message.split('\n')[0]}) — fallback на админ-контур`);
    }
  }
  const admin = new Client({ connectionString: cfg.connectionString });
  await admin.connect();
  const hasRole = (await admin.query(`select to_regrole('conditera_migrator') is not null as ok`)).rows[0].ok;
  if (!hasRole) return admin;
  await admin.end();
  const migrator = new Client({
    host: cfg.host, port: cfg.port, user: 'conditera_migrator',
    password: process.env.CONDITERA_MIGRATE_DB_PASSWORD || undefined, database: cfg.database,
  });
  try {
    await migrator.connect();
  } catch (e) {
    // Роль есть, но пароль не задан/неверен — даём понятную диагностику вместо сырого auth-fail
    console.error('[migrate] роль conditera_migrator есть, но подключиться не удалось (пароль не задан или неверен).');
    console.error('[migrate] Задайте CONDITERA_MIGRATE_DB_PASSWORD (Docker/staging-контур) или снимите пароль с роли (dev/trust).');
    console.error(`[migrate] причина: ${e.message.split('\n')[0]}`);
    process.exit(1);
  }
  console.log('[migrate] контур: conditera_migrator (не суперпользователь)');
  return migrator;
}
let client = await connectMigrator();

// Журнал миграций: схема создается только при первом прогоне (bootstrap-контур);
// при наличии схемы migrator не требует права CREATE на базу данных.
const schemaExists = (await client.query(`select 1 from pg_namespace where nspname = 'supabase_migrations'`)).rows.length > 0;
if (!schemaExists) await client.query(`create schema if not exists supabase_migrations`);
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

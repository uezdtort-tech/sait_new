#!/usr/bin/env node
// Bootstrap локального runtime PostgreSQL 17: initdb → роли Supabase → БД conditera → расширения → старт.
// Идемпотентен: повторный запуск ничего не разрушает и не пересоздаёт.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig } from './env.mjs';

const cfg = dbConfig();
const { pgBin, pgData, logDir, sockDir } = cfg;

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', ...opts });
}

function isRunning() {
  try {
    run(resolve(pgBin, 'pg_isready'), ['-h', cfg.host, '-p', String(cfg.port), '-t', '2']);
    return true;
  } catch {
    return false;
  }
}

function psql(sql, db = 'postgres') {
  return run(resolve(pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-c', sql]);
}

mkdirSync(logDir, { recursive: true });
mkdirSync(sockDir, { recursive: true });

if (!existsSync(resolve(pgData, 'PG_VERSION'))) {
  console.log('[bootstrap] initdb (одноразовая инициализация каталога данных)...');
  run(resolve(pgBin, 'initdb'), ['-D', pgData, '-U', cfg.user, '-A', 'trust', '-E', 'UTF8', '--locale=C.UTF-8']);
}

if (!isRunning()) {
  console.log('[bootstrap] запуск PostgreSQL 17 на', `${cfg.host}:${cfg.port}`);
  const logFile = resolve(logDir, 'postgres.log');
  const child = spawn(resolve(pgBin, 'pg_ctl'), ['-D', pgData, '-l', logFile, '-o', `-k ${sockDir} -h ${cfg.host} -p ${cfg.port} -c listen_addresses=${cfg.host}`, 'start'], { detached: true, stdio: 'ignore' });
  child.unref();
  // ждём готовности
  for (let i = 0; i < 30; i++) {
    if (isRunning()) break;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
  }
  if (!isRunning()) {
    console.error('[bootstrap] PostgreSQL не поднялся, см. runtime/logs/postgres.log');
    process.exit(1);
  }
}

// Роли Supabase-совместимого контура (для RLS и переносимости схемы)
for (const r of ['anon', 'authenticated', 'service_role', 'authenticator']) {
  try {
    psql(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${r}') THEN CREATE ROLE ${r} NOLOGIN; ELSE NULL; END IF; END $$;`);
  } catch (e) { console.error(`[bootstrap] роль ${r}:`, e.message); }
}
// Роли контуров приложения: conditera_app (runtime, INHERIT — наследует service_role для RLS-политик)
// и conditera_migrator (миграции/сид). CREATE/ALTER ROLE — зона администратора кластера (bootstrap).
for (const [r, opts] of [['conditera_app', 'LOGIN INHERIT'], ['conditera_migrator', 'LOGIN']]) {
  try {
    psql(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='${r}') THEN CREATE ROLE ${r} ${opts}; ELSE NULL; END IF; END $$;`);
  } catch (e) { console.error(`[bootstrap] роль ${r}:`, e.message); }
}
// Idempotent-нормализация атрибутов (роль могла быть создана ранее с другим набором)
try { psql(`ALTER ROLE conditera_app INHERIT;`); } catch (e) { console.error('[bootstrap] inherit:', e.message); }
// Пароль runtime-роли — только из окружения (prod: scram); в dev trust-аутентификация 127.0.0.1
if (process.env.CONDITERA_DB_PASSWORD) {
  try { psql(`ALTER ROLE conditera_app PASSWORD '${process.env.CONDITERA_DB_PASSWORD.replace(/'/g, "''")}'`); } catch (e) { console.error('[bootstrap] password:', e.message); }
}
try {
// inherit=true на самом membership (PG16+): атрибут фиксируется в момент GRANT — обновляем явно
  psql(`GRANT service_role TO conditera_app WITH INHERIT TRUE;`);
// Миграционный контур создаёт схему журнала и прикладные схемы: право CREATE на базу и public
// (в PG15+ право CREATE в public — у владельца БД; до первой миграции выдаётся здесь)
  psql(`GRANT CREATE ON DATABASE conditera TO conditera_migrator;`, 'conditera');
  psql(`GRANT USAGE, CREATE ON SCHEMA public TO conditera_migrator;`, 'conditera');
  psql(`GRANT USAGE ON SCHEMA public TO conditera_app;`, 'conditera');
} catch (e) { console.error('[bootstrap] grant service_role:', e.message); }

try {
  psql(`GRANT anon, authenticated, service_role TO authenticator;`);
} catch { /* уже выдано */ }

// База создаётся по факту существования, а не по маркеру: маркер мог остаться от
// первого прогона против другого кластера (перенос среды) — тогда свежий кластер
// оставался без БД и падал на первой же проверке.
function dbExists() {
  try {
    psql('SELECT 1', 'conditera');
    return true;
  } catch { return false; }
}

if (!dbExists()) {
  console.log('[bootstrap] создание базы conditera...');
  try { psql(`CREATE DATABASE conditera OWNER ${cfg.user}`); } catch (e) { console.error('[bootstrap] БД:', e.message); }
}
try { appendFileSync(resolve(pgData, '.conditera-db-created'), new Date().toISOString()); } catch { /* read-only pgdata — не критично */ }
var freshDb = true;

// Права контуров внутри conditera — строго после существования базы
// (миграционный контур создаёт схему журнала и прикладные схемы)
try {
  psql(`GRANT CREATE ON DATABASE conditera TO conditera_migrator;`, 'conditera');
  psql(`GRANT USAGE, CREATE ON SCHEMA public TO conditera_migrator;`, 'conditera');
  psql(`GRANT USAGE ON SCHEMA public TO conditera_app;`, 'conditera');
} catch (e) { console.error('[bootstrap] контуры conditera:', e.message); }

console.log('[bootstrap] включение расширений (vector, pg_trgm, unaccent, pgcrypto, btree_gin)...');
for (const ext of ['pgcrypto', 'pg_trgm', 'unaccent', 'btree_gin', 'vector']) {
  try { psql(`CREATE EXTENSION IF NOT EXISTS ${ext}`, 'conditera'); } catch (e) { console.error(`[bootstrap] ${ext}:`, e.message); }
}

let ver = '';
try {
  ver = run(resolve(pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', 'conditera', '-tAc', "SELECT version()"]).trim();
} catch (e) {
  console.error('[bootstrap] критично: база conditera недоступна после bootstrap:', e.message);
  process.exit(1);
}
console.log('[bootstrap] OK:', ver.slice(0, 60), '...');
const vec = run(resolve(pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', 'conditera', '-tAc', "SELECT extversion FROM pg_extension WHERE extname='vector'"]).trim();
console.log('[bootstrap] pgvector:', vec || 'НЕ УСТАНОВЛЕН');

// База создана только что (пересоздание среды/кластера): данные потеряны бы —
// восстанавливаем пользовательские данные из последнего дампа (db-backup.mjs),
// если он есть. Рабочую БД restore не трогает (защита users>0 внутри db-restore).
if (freshDb) {
  try {
    execFileSync('node', [resolve(import.meta.dirname, 'db-restore.mjs')], { stdio: 'inherit' });
  } catch (e) {
    // дамп отсутствует — чистое окружение для migrate+seed, это не ошибка bootstrap
    console.log('[bootstrap] дамп для восстановления не найден — будет выполнены migrate+seed');
  }
}

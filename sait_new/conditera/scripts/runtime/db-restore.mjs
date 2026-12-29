#!/usr/bin/env node
// Восстановление БД conditera из дампа db-backup.mjs (plain SQL, gzip).
// Защита от разрушения: если в целевой БД есть пользователи (public.users), restore
// выполняется ТОЛЬКО с флагом --force. Без источника — ошибка, ничего не трогает.
// Источник: argv[2] | последний runtime/backups/conditera-*.sql.gz | git-копия backups/conditera-latest.sql.gz.
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig, PROJECT_ROOT } from './env.mjs';

const cfg = dbConfig();
const force = process.argv.includes('--force');
const argFile = process.argv[2] && !process.argv[2].startsWith('--') ? resolve(process.argv[2]) : null;

function psql(sql, db = 'postgres') {
  return execFileSync(resolve(cfg.pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
}

function pickSource() {
  if (argFile && existsSync(argFile)) return argFile;
  const dir = resolve(cfg.logDir, '..', 'backups');
  if (existsSync(dir)) {
    const dumps = readdirSync(dir).filter((f) => f.startsWith('conditera-') && f.endsWith('.sql.gz')).sort();
    if (dumps.length) return resolve(dir, dumps[dumps.length - 1]);
  }
  const repoCopy = resolve(PROJECT_ROOT, 'backups', 'conditera-latest.sql.gz');
  if (existsSync(repoCopy)) return repoCopy;
  // Финальный fallback — ОБЕЗЛИЧЕННОЕ семя preview (единственный дамп в Git;
  // создаётся scripts/dev/anonymize-preview-dump.mjs). Живёт в репозитории и
  // переживает пересоздание песочницы: рабочие дампы с ПДн в Git не хранятся.
  const previewSeed = resolve(PROJECT_ROOT, 'backups', 'preview-seed.sql.gz');
  if (existsSync(previewSeed)) return previewSeed;
  return null;
}

const src = pickSource();
if (!src) {
  console.error('[restore] дамп не найден; используйте: node scripts/runtime/db-restore.mjs <file.sql.gz>');
  process.exit(1);
}

// БД должна существовать (bootstrap её создаёт)
try {
  psql(`SELECT 1`, cfg.database);
} catch {
  console.error(`[restore] БД ${cfg.database} недоступна — сначала npm run db:bootstrap`);
  process.exit(1);
}

let users = 0;
for (const tbl of ['auth.users', 'public.users']) {
  try {
    const n = psql(`SELECT count(*)::int AS n FROM ${tbl}`, cfg.database).match(/(\d+)/)?.[1] ?? '0';
    users += Number(n);
  } catch { /* таблицы ещё нет — пустая БД */ }
}
if (users !== 0 && !force) {
  console.error(`[restore] в БД уже есть данные (${users} записей в auth.users/public.users) — без --force восстановление не выполняется`);
  process.exit(1);
}

console.log(`[restore] восстанавливаю из ${src}`);
execFileSync('bash', ['-c', `exec gunzip -c "$1" | exec "$2" -h "$3" -p "$4" -U "$5" -d "$6" -v ON_ERROR_STOP=1`,
  'restore', src, resolve(cfg.pgBin, 'psql'), cfg.host, String(cfg.port), cfg.user, cfg.database],
  { stdio: ['pipe', 'pipe', 'inherit'] });

// Возврат ownership прикладных объектов conditera_migrator (миграционный контур):
// без этого ALTER/ADD COLUMN в последующих миграциях падают с permission denied.
psql(`DO $fix$
DECLARE r record;
BEGIN
  FOR r IN SELECT nspname FROM pg_namespace WHERE nspname IN ('auth','health','supabase_migrations') LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO conditera_migrator', r.nspname);
  END LOOP;
  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO conditera_migrator', r.schemaname, r.tablename);
  END LOOP;
  FOR r IN SELECT matviewname, schemaname FROM pg_matviews WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.matviewname);
  END LOOP;
  FOR r IN SELECT sequence_schema, sequence_name FROM information_schema.sequences WHERE sequence_schema IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO conditera_migrator', r.sequence_schema, r.sequence_name);
  END LOOP;
  FOR r IN SELECT schemaname, viewname FROM pg_views WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.viewname);
  END LOOP;
  FOR r IN SELECT oid::regprocedure::text AS sig FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.prokind = 'f'
              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO conditera_migrator', r.sig);
  END LOOP;
END $fix$;`, cfg.database);
console.log('[restore] ownership прикладных схем возвращён conditera_migrator');
// ACL-реанимация: старые/чужие дампы могли не нести GRANT'ы — применяем идемпотентные
// GRANT/REVOKE/ALTER DEFAULT PRIVILEGES из миграций (права conditera_app не теряются)
execFileSync('node', [resolve(import.meta.dirname, 'db-fix-acl.mjs')], { stdio: 'inherit' });
console.log('[restore] готово; недостающие миграции применит db:migrate');

// Загрузка переменных окружения из .env.local (без внешних зависимостей)
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
export const PROJECT_ROOT = ROOT;

export function loadEnv() {
  const envPath = resolve(ROOT, '.env.local');
  const env = {};
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !line.trim().startsWith('#')) {
        env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  }
  // Явные переменные процесса СТАРШЕ файла (12-factor): позволяют направить runtime-скрипты
  // (migrate/seed/backup/restore) в другое окружение — staging-БД, scratch-БД дрилла, CI.
  for (const [k, v] of Object.entries(process.env)) {
    if (/^[A-Z0-9_]+$/.test(k) && v !== undefined && v !== '') env[k] = v;
  }
  return env;
}

export function dbConfig() {
  const env = loadEnv();
  return {
    host: env.PGHOST || '127.0.0.1',
    port: Number(env.PGPORT || 5432),
    user: env.PGSUPERUSER || 'postgres',
    database: env.PGDATABASE || 'conditera',
    // Локальная dev-среда с trust-аутентификацией на 127.0.0.1
    connectionString: `postgresql://${env.PGSUPERUSER || 'postgres'}@${env.PGHOST || '127.0.0.1'}:${env.PGPORT || 5432}/${env.PGDATABASE || 'conditera'}`,
    pgBin: resolve(ROOT, 'runtime/pg/bin'),
    pgData: resolve(ROOT, 'runtime/pgdata'),
    logDir: resolve(ROOT, 'runtime/logs'),
    // Unix-socket вне дерева проекта: Turbopack/сканеры файлов падают на special-файлах
    sockDir: '/tmp/conditera-pgsock',
  };
}

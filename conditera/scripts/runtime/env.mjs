// Загрузка переменных окружения: process env имеет приоритет над .env.local.
// Правило изоляции контуров: всё, что задано в окружении процесса (Docker, CI,
// переменная сессии), перекрывает dev-файл .env.local — случайная подмена контура
// через .env.local невозможна. Без внешних зависимостей.
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..', '..');
export const PROJECT_ROOT = ROOT;

// База — .env.local (dev-соглашение), затем поверх — process env (контур запуска).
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
  // process env строго выше .env.local
  for (const [k, v] of Object.entries(process.env)) {
    if (/^[A-Z0-9_]+$/.test(k) && v !== undefined && v !== '') env[k] = v;
  }
  return env;
}

function escapeConnValue(v) {
  // URL-кодирование значения для connectionString (пароли с спецсимволами)
  return encodeURIComponent(v);
}

export function dbConfig() {
  const env = loadEnv();
  const host = env.PGHOST || '127.0.0.1';
  const port = Number(env.PGPORT || 5432);
  const user = env.PGSUPERUSER || 'postgres';
  const database = env.PGDATABASE || 'conditera';
  const password = env.PGPASSWORD || env.POSTGRES_PASSWORD || '';
  const auth = password ? `${escapeConnValue(user)}:${escapeConnValue(password)}@` : `${escapeConnValue(user)}@`;
  return {
    host,
    port,
    user,
    password,
    database,
    // Локальная dev-среда — trust-аутентификация на 127.0.0.1 (пароль не задаётся);
    // Docker/CI — пароль из окружения (PGPASSWORD или POSTGRES_PASSWORD из .env.docker).
    connectionString: `postgresql://${auth}${host}:${port}/${database}`,
    pgBin: resolve(ROOT, 'runtime/pg/bin'),
    pgData: resolve(ROOT, 'runtime/pgdata'),
    logDir: resolve(ROOT, 'runtime/logs'),
    // Unix-socket вне дерева проекта: Turbopack/сканеры файлов падают на special-файлах
    sockDir: '/tmp/conditera-pgsock',
  };
}

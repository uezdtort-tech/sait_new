// Единое серверное подключение к PostgreSQL 17 (логическая БД conditera).
// Приложение работает серверно через service-контур; RLS — последняя линия защиты.
import { Pool } from 'pg';

declare global {
  var __conditeraPool: Pool | undefined;
}

function readEnv(name: string): string | undefined {
  if (process.env[name]) return process.env[name];
  // В Next.js .env.local подгружается автоматически; в standalone-скриптах — нет.
  return undefined;
}

export const DB_NAME = readEnv('PGDATABASE') || 'conditera';

export const pool =
  globalThis.__conditeraPool ??
  new Pool({
    host: readEnv('PGHOST') || '127.0.0.1',
    port: Number(readEnv('PGPORT') || 5432),
    // Runtime-контур: отдельная роль conditera_app (не суперпользователь, RLS enforced).
    // Пароль — только из окружения (CONDITERA_DB_PASSWORD); в dev — trust-аутентификация на 127.0.0.1.
    user: readEnv('CONDITERA_DB_USER') || 'conditera_app',
    password: readEnv('CONDITERA_DB_PASSWORD') || undefined,
    database: DB_NAME,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

if (process.env.NODE_ENV !== 'production') globalThis.__conditeraPool = pool;

export async function query<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
  const res = await pool.query(sql, params);
  return res.rows as T[];
}

export async function queryOne<T = Record<string, unknown>>(sql: string, params?: unknown[]) {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

// Транзакционная обёртка: критические изменения выполняются атомарно
export async function withTransaction<T>(fn: (client: import('pg').PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
}

#!/usr/bin/env node
// Запуск PostgreSQL 17 (если не запущен). Идемпотентно.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig } from './env.mjs';

const cfg = dbConfig();
const { pgBin, pgData, logDir, sockDir } = cfg;
mkdirSync(logDir, { recursive: true });
mkdirSync(sockDir, { recursive: true });

function isRunning() {
  try {
    execFileSync(resolve(pgBin, 'pg_isready'), ['-h', cfg.host, '-p', String(cfg.port), '-t', '2']);
    return true;
  } catch { return false; }
}

if (isRunning()) { console.log('[db] PostgreSQL уже запущен'); process.exit(0); }
if (!existsSync(resolve(pgData, 'PG_VERSION'))) { console.error('[db] кластер не инициализирован — выполните npm run db:bootstrap'); process.exit(1); }

spawn(resolve(pgBin, 'pg_ctl'), ['-D', pgData, '-l', resolve(logDir, 'postgres.log'), '-o', `-k ${sockDir} -h ${cfg.host} -p ${cfg.port} -c listen_addresses=${cfg.host}`, 'start'], { detached: true, stdio: 'ignore' }).unref();
for (let i = 0; i < 30; i++) {
  if (isRunning()) { console.log('[db] PostgreSQL 17 запущен на', `${cfg.host}:${cfg.port}`); process.exit(0); }
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
}
console.error('[db] не удалось запустить, см. runtime/logs/postgres.log');
process.exit(1);

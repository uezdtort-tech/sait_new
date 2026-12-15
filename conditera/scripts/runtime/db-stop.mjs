#!/usr/bin/env node
// Корректная остановка PostgreSQL (fast shutdown, без удаления данных).
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { dbConfig } from './env.mjs';
const cfg = dbConfig();
try {
  execFileSync(resolve(cfg.pgBin, 'pg_ctl'), ['-D', cfg.pgData, '-m', 'fast', 'stop']);
  console.log('[db] PostgreSQL остановлен');
} catch (e) {
  console.log('[db] PostgreSQL уже не запущен');
}

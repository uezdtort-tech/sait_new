#!/usr/bin/env node
// Статус локального runtime PostgreSQL 17.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig } from './env.mjs';
const cfg = dbConfig();
if (!existsSync(resolve(cfg.pgData, 'PG_VERSION'))) { console.log('status: not-initialized'); process.exit(0); }
try {
  const v = execFileSync(resolve(cfg.pgBin, 'pg_isready'), ['-h', cfg.host, '-p', String(cfg.port), '-t', '2']).toString().trim();
  const ver = execFileSync(resolve(cfg.pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', 'conditera', '-tAc', 'SELECT version()']).toString().trim();
  console.log('status: running');
  console.log(ver);
  console.log(v);
} catch {
  console.log('status: stopped');
}

#!/usr/bin/env node
// Реанимация ACL после restore: повторное применение ТОЛЬКО идемпотентных
// GRANT / REVOKE / ALTER DEFAULT PRIVILEGES из миграций. Остальной SQL (CREATE
// POLICY, функции в $$-блоках) не трогается — журналы миграций остаются честными.
// Вызывается из db-restore.mjs и вручную: node scripts/runtime/db-fix-acl.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig, PROJECT_ROOT } from './env.mjs';

const cfg = dbConfig();
const migDir = resolve(PROJECT_ROOT, 'supabase', 'migrations');

// Statements вне $$-блоков, начинающиеся с GRANT/REVOKE/ALTER DEFAULT PRIVILEGES — идемпотентны
function aclStatements(sql) {
  const out = [];
  let stmt = '';
  let inDollar = false;
  for (const line of sql.split('\n')) {
    stmt += line + '\n';
    if (line.split('$$').length - 1 === 1) inDollar = !inDollar;
    if (!inDollar && line.includes(';')) {
      const t = stmt.trim();
      // statement может начинаться с комментариев — отрезаем их перед тестом
      const body = t.replace(/^(?:--[^\n]*\n)+/, '').trim();
      if (!t.includes('$$') && body && /^\s*(grant|revoke|alter default privileges)/i.test(body)) out.push(body);
      stmt = '';
    }
  }
  return out;
}

const files = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
let applied = 0;
for (const f of files) {
  const stmts = aclStatements(readFileSync(resolve(migDir, f), 'utf8'));
  for (const s of stmts) {
    try {
      execFileSync(resolve(cfg.pgBin, 'psql'), ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', cfg.database, '-v', 'ON_ERROR_STOP=1', '-c', s], { stdio: ['ignore', 'pipe', 'pipe'] });
      applied++;
    } catch (e) {
      console.error(`[fix-acl] ${f}: ${s.trim().slice(0, 60)}… — ${e.message.split('\n')[0]}`);
    }
  }
}
console.log(`[fix-acl] применено ${applied} ACL-операторов из ${files.length} миграций`);

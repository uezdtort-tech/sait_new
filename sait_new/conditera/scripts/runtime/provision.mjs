#!/usr/bin/env node
// Полное перепроведение runtime после переработки песочницы: PG 17.6 + pgvector в runtime/.
// Идемпотентно: пропускает уже установленные компоненты.
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

// Корень проекта — от расположения скрипта (переносимость между средами)
const ROOT = resolve(import.meta.dirname, '..', '..');
const RT = resolve(ROOT, 'runtime');
const PG_DIR = resolve(RT, 'pg');

if (existsSync(resolve(PG_DIR, 'bin/pg_ctl'))) {
  console.log('[provision] PostgreSQL уже на месте');
} else {
  console.log('[provision] скачивание PostgreSQL 17.6.0 (theseus-rs, полная сборка)...');
  rmSync(PG_DIR, { recursive: true, force: true });
  const tar = resolve(RT, 'pg17.tar.gz');
  execFileSync('curl', ['-sL', '-m', '300', '-o', tar, 'https://github.com/theseus-rs/postgresql-binaries/releases/download/17.6.0/postgresql-17.6.0-x86_64-unknown-linux-gnu.tar.gz']);
  execFileSync('tar', ['-xzf', tar, '-C', RT]);
  rmSync(tar);
  const extracted = resolve(RT, 'postgresql-17.6.0-x86_64-unknown-linux-gnu');
  execFileSync('mv', [extracted, PG_DIR]);
  console.log('[provision] PostgreSQL 17.6 развёрнут:', execFileSync(resolve(PG_DIR, 'bin/pg_ctl'), ['--version'], { encoding: 'utf8' }).trim());
}

const pgvectorLib = resolve(PG_DIR, 'lib/vector.so');
if (existsSync(pgvectorLib)) {
  console.log('[provision] pgvector уже скомпилирован');
} else {
  console.log('[provision] клонирование и сборка pgvector 0.8.1...');
  const src = resolve(RT, 'pgvector-src');
  rmSync(src, { recursive: true, force: true });
  execFileSync('git', ['clone', '-q', '--depth', '1', '--branch', 'v0.8.1', 'https://github.com/pgvector/pgvector.git', src]);
  execFileSync('make', ['-s', `PG_CONFIG=${resolve(PG_DIR, 'bin/pg_config')}`], { cwd: src });
  execFileSync('make', [`PG_CONFIG=${resolve(PG_DIR, 'bin/pg_config')}`, 'install'], { cwd: src });
  rmSync(src, { recursive: true, force: true });
  if (!existsSync(pgvectorLib)) throw new Error('pgvector не собрался');
  console.log('[provision] pgvector 0.8.1 установлен');
}

console.log('[provision] готово');

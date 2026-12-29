#!/usr/bin/env node
// Логический дамп БД conditera: pg_dump → gzip → runtime/backups/<ts>.sql.gz.
// Вторая копия — backups/conditera-latest.sql.gz (ЛОКАЛЬНАЯ, вне Git с 2026-12-29:
// дампы рабочей БД содержат ПДн и криптометериалы сессий и в Git не попадают —
// см. .gitignore и scripts/dev/anonymize-preview-dump.mjs).
// Носитель данных для восстановления после пересоздания песочницы — ОБЕЗЛИЧЕННОЕ
// семя backups/preview-seed.sql.gz (git-отслеживаемое), fallback в db-restore.mjs.
// Ротация: в runtime/backups остаются последние KEEP дампов.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, copyFileSync, unlinkSync, statSync, existsSync } from 'node:fs';
import { resolve, basename } from 'node:path';
import { dbConfig, PROJECT_ROOT } from './env.mjs';

const cfg = dbConfig();
const KEEP = 5;
const outDir = resolve(cfg.logDir, '..', 'backups');
const repoBackup = resolve(PROJECT_ROOT, 'backups', 'conditera-latest.sql.gz');

function main() {
  mkdirSync(outDir, { recursive: true });
  const ts = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const outFile = resolve(outDir, `conditera-${ts}.sql.gz`);
  // Владельцы и GRANT'ы сохраняются; --clean --if-exists позволяет db-restore --force
  // восстанавливать поверх существующей БД (DROP IF EXISTS перед CREATE)
  const dump = execFileSync(
    resolve(cfg.pgBin, 'pg_dump'),
    ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '--clean', '--if-exists', cfg.database],
    { maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' }
  );
  execFileSync('bash', ['-c', 'exec gzip -9 > "$1"', 'gzip', outFile], { input: dump, stdio: ['pipe', 'pipe', 'inherit'] });
  const size = statSync(outFile).size;
  if (size < 500) throw new Error(`дамп подозрительно мал (${size} байт) — не сохраняю`);
  // git-отслеживаемая копия — ТОЛЬКО для основного (dev/production) контура.
  // Дриллы staging/scratch направляются env-переменными (PGPORT/PGDATABASE) и НЕ должны
  // затирать git-копию основного контура: CONDITERA_BACKUP_GIT_COPY=0 отключает её.
  if (process.env.CONDITERA_BACKUP_GIT_COPY === '0') {
    console.log('[backup] git-копия пропущена (CONDITERA_BACKUP_GIT_COPY=0 — дрилл вторичного контура)');
  } else {
    try {
      const repoDir = resolve(repoBackup, '..');
      mkdirSync(repoDir, { recursive: true });
      copyFileSync(outFile, repoBackup);
    } catch (e) {
      console.error('[backup] git-копия не удалась:', e.message);
    }
  }
  // ротация
  const dumps = readdirSync(outDir).filter((f) => f.startsWith('conditera-') && f.endsWith('.sql.gz')).sort();
  for (const old of dumps.slice(0, Math.max(0, dumps.length - KEEP))) {
    try { unlinkSync(resolve(outDir, old)); } catch { /* уже удалён */ }
  }
  console.log(`[backup] ${basename(outFile)} — ${(size / 1024).toFixed(0)} КБ; git-копия: ${existsSync(repoBackup) ? 'ok' : 'нет'}`);
}

try {
  main();
} catch (e) {
  console.error('[backup] ошибка:', e.message);
  process.exit(1);
}

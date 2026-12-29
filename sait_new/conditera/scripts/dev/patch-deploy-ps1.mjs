// Патч deploy/windows/*.ps1 (§8 задания):
//   1) common.ps1  — Wait-HttpOk: гейт только на 2xx/3xx (4xx = ошибка маршрута, не успех);
//   2) status.ps1  — та же честная граница для Kong-проверки;
//   3) backup.ps1  — явный exit 0 (надёжный $LASTEXITCODE для update.ps1);
//   4) restore.ps1 — возврат ownership прикладных схем conditera_migrator (как в db-restore.mjs),
//                    иначе последующие миграции падают permission denied;
//   5) stop.ps1    — отсутствующий сценарий «остановка» (docker compose stop, без удаления).
// Сохраняет UTF-8 BOM и CRLF.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';

const WIN = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'deploy', 'windows');
let failures = 0;

function patch(file, from, to, label) {
  const p = resolve(WIN, file);
  let t = readFileSync(p, 'utf8');
  if (t.includes(to)) { console.log(`SKIP ${file}: ${label} уже применено`); return; }
  if (!t.includes(from)) { console.error(`FAIL ${file}: не найден блок для «${label}»`); failures += 1; return; }
  t = t.replace(from, to);
  writeFileSync(p, t);
  console.log(`OK   ${file}: ${label}`);
}

const C = '\r\n';

// --- 1. common.ps1: Wait-HttpOk 2xx/3xx ---
patch('common.ps1',
  `            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500 -and $bodyOk) {`,
  `            # 2xx/3xx = готов; 4xx (например 404) — маршрут сломан, готовностью не считается\r\n            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400 -and $bodyOk) {`,
  'Wait-HttpOk 2xx/3xx');

// --- 2. status.ps1: Kong health честная граница ---
patch('status.ps1',
  `    Check "Kong/GoTrue /auth/v1/health: $($auth.Content)" ($auth.StatusCode -ge 200 -and $auth.StatusCode -lt 500)`,
  `    Check "Kong/GoTrue /auth/v1/health: $($auth.Content)" ($auth.StatusCode -ge 200 -and $auth.StatusCode -lt 400)`,
  'Kong health 2xx/3xx');

// --- 3. backup.ps1: явный exit 0 ---
patch('backup.ps1',
  `Write-Warn2 "Скопируйте дамп на другой диск/носитель (правило: бэкап не живёт только на том же диске)."`,
  `Write-Warn2 "Скопируйте дамп на другой диск/носитель (правило: бэкап не живёт только на том же диске)."\r\nexit 0`,
  'exit 0');

// --- 4. restore.ps1: ownership-fix перед переключением ---
patch('restore.ps1',
  `# --- 3. Подмена: текущая -> pre_restore_<штамп>, restore -> рабочая ---`,
  `# --- 2b. Возврат ownership прикладных схем conditera_migrator (зеркало db-restore.mjs):\r\n# pg_restore шёл с --no-owner --role=postgres, объекты ушли под postgres — без этого\r\n# блока следующие миграции падают permission denied.\r\nWrite-Step "Возврат ownership прикладных схем (conditera_migrator)"\r\n$ownFix = @'\r\nDO $fix$\r\nDECLARE r record;\r\nBEGIN\r\n  FOR r IN SELECT nspname FROM pg_namespace WHERE nspname IN ('auth','health','supabase_migrations') LOOP\r\n    EXECUTE format('ALTER SCHEMA %I OWNER TO conditera_migrator', r.nspname);\r\n  END LOOP;\r\n  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP\r\n    EXECUTE format('ALTER TABLE %I.%I OWNER TO conditera_migrator', r.schemaname, r.tablename);\r\n  END LOOP;\r\n  FOR r IN SELECT sequence_schema, sequence_name FROM information_schema.sequences WHERE sequence_schema IN ('auth','health','supabase_migrations','public') LOOP\r\n    EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO conditera_migrator', r.sequence_schema, r.sequence_name);\r\n  END LOOP;\r\n  FOR r IN SELECT schemaname, viewname FROM pg_views WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP\r\n    EXECUTE format('ALTER VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.viewname);\r\n  END LOOP;\r\n  FOR r IN SELECT matviewname, schemaname FROM pg_matviews WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP\r\n    EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.matviewname);\r\n  END LOOP;\r\n  FOR r IN SELECT oid::regprocedure::text AS sig FROM pg_proc p\r\n            WHERE p.pronamespace = 'public'::regnamespace\r\n              AND p.prokind = 'f'\r\n              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP\r\n    EXECUTE format('ALTER FUNCTION %s OWNER TO conditera_migrator', r.sig);\r\n  END LOOP;\r\nEND $fix$;\r\n'@\r\n$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera_restore', '-c', $ownFix)\r\nAssert-ComposeExit -Result $r -Action 'ownership fix'\r\n\r\n# --- 3. Подмена: текущая -> pre_restore_<штамп>, restore -> рабочая ---`,
  'ownership fix');

// --- 5. stop.ps1: отсутствующий сценарий остановки ---
const stop = resolve(WIN, 'stop.ps1');
if (!existsSync(stop)) {
  const lines = [
    '\uFEFF#Requires -Version 5.1',
    '<#',
    '.SYNOPSIS',
    '    Остановка стека Conditera (контейнеры сохраняются, данные в томах не трогаются).',
    '.DESCRIPTION',
    '    docker compose stop — без down, без удаления контейнеров и томов.',
    '    Запуск после остановки: restart.ps1 или deploy.ps1 (без -InitEnv секреты сохраняются).',
    '.EXAMPLE',
    '    .\\deploy\\windows\\stop.ps1',
    '#>',
    'param()',
    '',
    "$ErrorActionPreference = 'Stop'",
    '. "$PSScriptRoot\\common.ps1"',
    '',
    'Write-Host "=== Остановка Conditera ===" -ForegroundColor White',
    'Assert-DockerReady',
    '',
    'Write-Step "docker compose stop (контейнеры и тома сохраняются)"',
    "$r = Invoke-Compose -ComposeArgs @('stop')",
    "Assert-ComposeExit -Result $r -Action 'stop'",
    '',
    'Write-Ok "Стек остановлен. Запуск: .\\deploy\\windows\\restart.ps1"',
    'exit 0',
    '',
  ];
  writeFileSync(stop, lines.join(C));
  console.log('OK   stop.ps1: создан');
} else {
  console.log('SKIP stop.ps1: уже существует');
}

console.log(failures === 0 ? 'PATCHES OK' : `PATCHES: ${failures} неудач`);
process.exit(failures === 0 ? 0 : 1);

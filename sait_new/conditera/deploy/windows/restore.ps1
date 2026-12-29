#Requires -Version 5.1
<#
.SYNOPSIS
    Восстановление БД Conditera из дампа (безопасная схема: восстановление в новую БД + подмена).
.DESCRIPTION
    1) Дамп восстанавливается в ОТДЕЛЬНУЮ базу conditera_restore;
    2) контрольные проверки (число объектов, счётчики таблиц);
    3) текущая conditera переименовывается в conditera_pre_restore_<штамп> (НЕ удаляется);
    4) conditera_restore переименовывается в conditera; сервисы перезапускаются.
    Требует -Force или подтверждения в диалоге: операция переключает рабочую базу.
.EXAMPLE
    .\deploy\windows\restore.ps1 -File backups\conditera-latest.dump -Force
#>
param(
    [Parameter(Mandatory=$true)][string]$File,
    [switch]$Force,
    [switch]$SkipPreBackup
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Восстановление Conditera из дампа ===" -ForegroundColor White
Assert-DockerReady

if (-not (Test-Path $File)) {
    Write-Err2 "Файл дампа не найден: $File"
    exit 1
}

if (-not $Force) {
    $answer = Read-Host "Будет переключена рабочая БД на содержимое $File. Продолжить? (yes/no)"
    if ($answer -ne 'yes') { Write-Warn2 "Отменено пользователем."; exit 1 }
}

# --- 0. Предохранительный бэкап текущего состояния ---
if (-not $SkipPreBackup) {
    Write-Step "Предохранительный бэкап текущего состояния"
    & "$PSScriptRoot\backup.ps1"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$fileName = (Get-Item $File).Name
$remotePath = "/tmp/$fileName"

# --- 1. Копирование дампа в контейнер и восстановление в отдельную БД ---
Write-Step "Копирование дампа в контейнер db"
$r = Invoke-Compose -ComposeArgs @('cp', $File, "db:$remotePath")
Assert-ComposeExit -Result $r -Action 'cp (хост -> db)'

Write-Step "Создание отдельной базы conditera_restore"
$null = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', 'DROP DATABASE IF EXISTS conditera_restore') -Quiet
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', 'CREATE DATABASE conditera_restore OWNER postgres')
Assert-ComposeExit -Result $r -Action 'CREATE DATABASE'

Write-Step "pg_restore в conditera_restore (это может занять несколько минут)"
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'pg_restore', '-U', 'postgres', '-d', 'conditera_restore', '--no-owner', '--role=postgres', $remotePath)
if ($r.ExitCode -ne 0) {
    Write-Warn2 "pg_restore вернул код $($r.ExitCode) — просматриваем ошибки:"
    $r.Output | Select-Object -Last 20 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray }
    Write-Err2 "Восстановление не удалось; рабочая база НЕ затронута."
    exit 1
}

# --- 2. Контрольные проверки восстановленной копии ---
Write-Step "Контрольные проверки (profiles / products / orders / миграции)"
$checks = @(
    @{ Name = 'профили';    Sql = 'select count(*) from public.profiles' },
    @{ Name = 'товары';     Sql = 'select count(*) from public.products' },
    @{ Name = 'заказы';     Sql = 'select count(*) from public.orders' },
    @{ Name = 'миграции';   Sql = 'select count(*) from supabase_migrations.schema_migrations' }
)
foreach ($c in $checks) {
    $r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera_restore', '-tAc', $c.Sql) -Quiet
    if ($r.ExitCode -ne 0) {
        Write-Err2 "Проверка '$($c.Name)' не выполнена в восстановленной базе — отмена переключения."
        exit 1
    }
    Write-Ok "$($c.Name): $($r.Output[0])"
}

# --- 2b. Возврат ownership прикладных схем conditera_migrator (зеркало db-restore.mjs):
# pg_restore шёл с --no-owner --role=postgres, объекты ушли под postgres — без этого
# блока следующие миграции падают permission denied.
Write-Step "Возврат ownership прикладных схем (conditera_migrator)"
$ownFix = @'
DO $fix$
DECLARE r record;
BEGIN
  FOR r IN SELECT nspname FROM pg_namespace WHERE nspname IN ('auth','health','supabase_migrations') LOOP
    EXECUTE format('ALTER SCHEMA %I OWNER TO conditera_migrator', r.nspname);
  END LOOP;
  FOR r IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO conditera_migrator', r.schemaname, r.tablename);
  END LOOP;
  FOR r IN SELECT sequence_schema, sequence_name FROM information_schema.sequences WHERE sequence_schema IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER SEQUENCE %I.%I OWNER TO conditera_migrator', r.sequence_schema, r.sequence_name);
  END LOOP;
  FOR r IN SELECT schemaname, viewname FROM pg_views WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.viewname);
  END LOOP;
  FOR r IN SELECT matviewname, schemaname FROM pg_matviews WHERE schemaname IN ('auth','health','supabase_migrations','public') LOOP
    EXECUTE format('ALTER MATERIALIZED VIEW %I.%I OWNER TO conditera_migrator', r.schemaname, r.matviewname);
  END LOOP;
  FOR r IN SELECT oid::regprocedure::text AS sig FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.prokind = 'f'
              AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO conditera_migrator', r.sig);
  END LOOP;
END $fix$;
'@
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera_restore', '-c', $ownFix)
Assert-ComposeExit -Result $r -Action 'ownership fix'

# --- 3. Подмена: текущая -> pre_restore_<штамп>, restore -> рабочая ---
Write-Step "Переключение рабочей базы"
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-tAc', "select count(*) from pg_stat_activity where datname = 'conditera' and pid <> pg_backend_pid()") -Quiet
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'conditera' AND pid <> pg_backend_pid()") -Quiet
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', "ALTER DATABASE conditera RENAME TO conditera_pre_restore_$stamp")
Assert-ComposeExit -Result $r -Action 'RENAME (текущая -> pre_restore)'
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'postgres', '-c', 'ALTER DATABASE conditera_restore RENAME TO conditera')
Assert-ComposeExit -Result $r -Action 'RENAME (restore -> conditera)'
$null = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'rm', '-f', $remotePath) -Quiet

# --- 4. Перезапуск сервисов, работающих с БД ---
Write-Step "Перезапуск app/chat/worker (переподключение к БД)"
$null = Invoke-Compose -ComposeArgs @('restart', 'app', 'chat', 'worker') -Quiet
$null = Wait-HttpOk -Name 'Приложение после восстановления' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 120

Write-Host ""
Write-Ok "Восстановление завершено. Рабочая БД = содержимое дампа $fileName"
Write-Ok "Прежняя база сохранена как conditera_pre_restore_$stamp (удалите вручную после проверки)."

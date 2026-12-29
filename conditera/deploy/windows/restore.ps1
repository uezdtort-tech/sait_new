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

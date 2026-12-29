#Requires -Version 5.1
<#
.SYNOPSIS
    Резервное копирование БД Conditera (pg_dump в custom-формате).
.DESCRIPTION
    Дамп создаётся ВНУТРИ контейнера db (binary-safe), копируется на хост через
    docker compose cp, проверяется pg_restore --list и ротируется.
    Хранится: backups\conditera-YYYYMMDD-HHmmss.dump (+ conditera-latest.dump).
    Держим последние -Keep копий; старые удаляются только после успешной записи новой.
.EXAMPLE
    .\deploy\windows\backup.ps1
    .\deploy\windows\backup.ps1 -Keep 30
#>
param(
    [int]$Keep = 14
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Резервное копирование Conditera ===" -ForegroundColor White
Assert-DockerReady

if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$fileName = "conditera-$stamp.dump"
$remotePath = "/tmp/$fileName"

# --- 1. Дамп внутри контейнера ---
Write-Step "pg_dump (custom-формат) внутри контейнера db"
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'pg_dump', '-U', 'postgres', '-d', 'conditera', '-Fc', '-f', $remotePath)
Assert-ComposeExit -Result $r -Action 'pg_dump'

# --- 2. Проверка дампа ДО передачи на хост ---
Write-Step "Проверка целостности (pg_restore --list)"
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'pg_restore', '--list', $remotePath)
Assert-ComposeExit -Result $r -Action 'pg_restore --list'
$entries = ($r.Output | Measure-Object).Count
Write-Ok "Дамп содержит $entries объектов"

# --- 3. Копирование на хост ---
Write-Step "Копирование на хост (docker compose cp)"
$localPath = Join-Path $BackupDir $fileName
$r = Invoke-Compose -ComposeArgs @('cp', "db:$remotePath", $localPath)
Assert-ComposeExit -Result $r -Action 'cp'
$null = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'rm', '-f', $remotePath) -Quiet

if (-not (Test-Path $localPath) -or (Get-Item $localPath).Length -lt 1024) {
    Write-Err2 "Файл дампа отсутствует или подозрительно мал: $localPath"
    exit 1
}
$sizeMb = [Math]::Round((Get-Item $localPath).Length / 1MB, 2)
Write-Ok "Создан $fileName ($sizeMb MB)"

# --- 4. Указатель последней копии ---
Copy-Item $localPath (Join-Path $BackupDir 'conditera-latest.dump') -Force
Write-Ok "Обновлён указатель conditera-latest.dump"

# --- 5. Ротация: удаляем только самый старый сверх -Keep (нужные копии не трогаем) ---
$old = Get-ChildItem -Path $BackupDir -Filter 'conditera-*.dump' |
    Where-Object { $_.Name -ne 'conditera-latest.dump' } |
    Sort-Object Name |
    Select-Object -First ([Math]::Max(0, (Get-ChildItem -Path $BackupDir -Filter 'conditera-*.dump' | Where-Object { $_.Name -ne 'conditera-latest.dump' }).Count - $Keep))
foreach ($f in $old) {
    Remove-Item $f.FullName -Force
    Write-Warn2 "Ротация: удалён $($_.Name) (сверх лимита $Keep)"
}

Write-Host ""
Write-Ok "Бэкап завершён. Восстановление: .\deploy\windows\restore.ps1 -File $localPath"
Write-Warn2 "Скопируйте дамп на другой диск/носитель (правило: бэкап не живёт только на том же диске)."
exit 0

#Requires -Version 5.1
<#
.SYNOPSIS
    Откат Conditera к предыдущим образам (conditera-app:previous / conditera-worker:previous).
.DESCRIPTION
    Откат на уровне образов: :previous -> :local, пересоздание контейнеров, health-гейт.
    Миграции БД forward-only и откатом образа не отменяются — при необходимости
    вернуть и данные используйте restore.ps1 с pre-deploy бэкапом (update.ps1 создаёт его автоматически).
.EXAMPLE
    .\deploy\windows\rollback.ps1 -Force
#>
param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Откат Conditera ===" -ForegroundColor White
Assert-DockerReady

$missing = @()
foreach ($prev in @('conditera-app:previous', 'conditera-worker:previous')) {
    $null = & docker image inspect $prev 2>$null
    if ($LASTEXITCODE -ne 0) { $missing += $prev }
}
if ($missing.Count -gt 0) {
    Write-Err2 "Образы :previous не найдены: $($missing -join ', ') — откатываться не на что."
    Write-Host "Метка :previous создаётся update.ps1 перед сборкой новой версии." -ForegroundColor Gray
    exit 1
}

if (-not $Force) {
    $answer = Read-Host "Откатить контейнеры к предыдущим образам? Данные БД остаются как есть. (yes/no)"
    if ($answer -ne 'yes') { Write-Warn2 "Отменено."; exit 1 }
}

Write-Step "Переключение меток: previous -> local"
& docker tag conditera-app:previous conditera-app:local
& docker tag conditera-worker:previous conditera-worker:local
Write-Ok "Метки переключены"

Write-Step "Пересоздание контейнеров из откаченных образов"
$r = Invoke-Compose -ComposeArgs @('up', '-d', '--force-recreate')
Assert-ComposeExit -Result $r -Action 'up --force-recreate'

$null = Wait-HttpOk -Name 'Приложение после отката' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 180
Write-Ok "Откат завершён."
Show-Summary

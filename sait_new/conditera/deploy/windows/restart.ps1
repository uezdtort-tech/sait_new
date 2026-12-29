#Requires -Version 5.1
<#
.SYNOPSIS
    Обычный перезапуск Conditera без пересборки образов.
.DESCRIPTION
    Перезапускает работающие сервисы стека и проверяет health-гейты.
    Миграции при перезапуске НЕ применяются (это делает update.ps1 / deploy.ps1).
.EXAMPLE
    .\deploy\windows\restart.ps1
    .\deploy\windows\restart.ps1 -Recreate   # пересоздать контейнеры из текущих образов
#>
param(
    [switch]$Recreate
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Перезапуск Conditera ===" -ForegroundColor White
Assert-DockerReady
Assert-RequiredEnv

if ($Recreate) {
    Write-Step "Пересоздание контейнеров (без сборки)"
    $r = Invoke-Compose -ComposeArgs @('up', '-d', '--force-recreate')
    Assert-ComposeExit -Result $r -Action 'up --force-recreate'
} else {
    Write-Step "Перезапуск сервисов"
    $r = Invoke-Compose -ComposeArgs @('restart')
    Assert-ComposeExit -Result $r -Action 'restart'
}

Write-Step "Проверка готовности"
$null = Wait-HttpOk -Name 'Kong' -Url 'http://127.0.0.1:8000/auth/v1/health'  -TimeoutSec 120
$null = Wait-HttpOk -Name 'Приложение' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 120

Write-Ok "Перезапуск завершён."
Show-Summary

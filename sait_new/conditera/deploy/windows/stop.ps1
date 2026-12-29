#Requires -Version 5.1
<#
.SYNOPSIS
    Остановка стека Conditera (контейнеры сохраняются, данные в томах не трогаются).
.DESCRIPTION
    docker compose stop — без down, без удаления контейнеров и томов.
    Запуск после остановки: restart.ps1 или deploy.ps1 (без -InitEnv секреты сохраняются).
.EXAMPLE
    .\deploy\windows\stop.ps1
#>
param()

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Остановка Conditera ===" -ForegroundColor White
Assert-DockerReady

Write-Step "docker compose stop (контейнеры и тома сохраняются)"
$r = Invoke-Compose -ComposeArgs @('stop')
Assert-ComposeExit -Result $r -Action 'stop'

Write-Ok "Стек остановлен. Запуск: .\deploy\windows\restart.ps1"
exit 0

#Requires -Version 5.1
<#
.SYNOPSIS
    Обновление Conditera: pre-deploy бэкап, сборка, миграции, health-гейты, автооткат образа.
.DESCRIPTION
    Порядок: 1) резервная копия БД (pre-deploy); 2) текущие образы помечаются :previous;
    3) сборка новых образов; 4) docker compose up -d (включая миграции);
    5) health-гейт приложения. Если приложение не ожило — автоматический откат к
    образам :previous. Миграции БД необратимы (forward-only): если откат образа
    недостаточен, используйте restore.ps1 с бэкапом, созданным на шаге 1.
    Опционально -GitPull подтягивает исходники (ветка main).
.EXAMPLE
    .\deploy\windows\update.ps1
    .\deploy\windows\update.ps1 -GitPull -Seed
#>
param(
    [switch]$GitPull,
    [switch]$Seed
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Обновление Conditera ===" -ForegroundColor White
Assert-DockerReady
Assert-RequiredEnv

# --- 1. Pre-deploy backup ---
Write-Step "Шаг 1/5: pre-deploy бэкап БД"
& "$PSScriptRoot\backup.ps1"
if ($LASTEXITCODE -ne 0) {
    Write-Err2 "Pre-deploy бэкап не удался — обновление остановлено (health-правило: без бэкапа деплоя нет)."
    exit 1
}

# --- 2. (Опционально) обновление исходников ---
if ($GitPull) {
    Write-Step "Шаг 2/5: git pull (ветка main)"
    & git -C $RepoRoot pull --ff-only
    if ($LASTEXITCODE -ne 0) { Write-Err2 "git pull не удался (возможны локальные изменения)"; exit 1 }
}

# --- 3. Пометка текущих образов как :previous ---
Write-Step "Шаг 3/5: пометка текущих образов conditera-app:local / conditera-worker:local как :previous"
foreach ($img in @('conditera-app:local', 'conditera-worker:local')) {
    $prev = $img -replace ':local', ':previous'
    $exists = & docker image inspect $img 2>$null
    if ($LASTEXITCODE -eq 0) {
        & docker tag $img $prev
        Write-Ok "$img -> $prev"
    } else {
        Write-Warn2 "Образ $img не найден (первое развёртывание? используйте deploy.ps1)"
    }
}

# --- 4. Сборка и подъём (миграции выполняются сервисом migrate автоматически) ---
Write-Step "Шаг 4/5: сборка и запуск обновлённого стека"
$r = Invoke-Compose -ComposeArgs @('build', 'app', 'chat', 'worker')
Assert-ComposeExit -Result $r -Action 'build'
$r = Invoke-Compose -ComposeArgs @('up', '-d')
Assert-ComposeExit -Result $r -Action 'up'

Write-Step "Ожидание миграций и health-гейтов"
$null = Wait-HttpOk -Name 'Kong' -Url 'http://127.0.0.1:8000/auth/v1/health' -TimeoutSec 180
$appOk = Wait-HttpOk -Name 'Приложение' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 240

if (-not $appOk) {
    Write-Err2 "Health-гейт не пройден — АВТООТКАТ к образам :previous"
    foreach ($img in @('conditera-app:local', 'conditera-worker:local')) {
        $prev = $img -replace ':local', ':previous'
        $exists = & docker image inspect $prev 2>$null
        if ($LASTEXITCODE -eq 0) { & docker tag $prev $img; Write-Ok "откат: $prev -> $img" }
    }
    $r = Invoke-Compose -ComposeArgs @('up', '-d', '--force-recreate')
    $null = Wait-HttpOk -Name 'Приложение после отката' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 180
    Write-Warn2 "Стек откатился к предыдущим образам. Если нужно вернуть и данные — restore.ps1 с pre-deploy бэкапом."
    exit 1
}

# --- 5. Опциональный сид ---
if ($Seed) {
    Write-Step "Шаг 5/5: идемпотентный seed"
    $r = Invoke-Compose -ComposeArgs @('run', '--rm', 'app', 'node', 'scripts/seed.mjs')
    Assert-ComposeExit -Result $r -Action 'run seed'
}

Write-Host ""
Write-Ok "Обновление завершено успешно."
Show-Summary
Write-Host "Состояние: .\deploy\windows\status.ps1" -ForegroundColor Gray

#Requires -Version 5.1
<#
.SYNOPSIS
    Проверка состояния стека Conditera (контейнеры, health, БД, worker, миграции).
.EXAMPLE
    .\deploy\windows\status.ps1
#>
param()

$ErrorActionPreference = 'Continue'
. "$PSScriptRoot\common.ps1"

if (-not (Test-DockerReady)) {
    Write-Err2 "Docker недоступен — стек не проверяется."
    exit 1
}

$failures = 0
function Check { param([string]$Name, [bool]$Ok, [string]$Extra = '')
    if ($Ok) { Write-Ok "$Name" } else { $script:failures++; Write-Err2 "$Name $($Extra)" }
}

Write-Host "=== Состояние Conditera ===" -ForegroundColor White

# --- Контейнеры ---
Write-Step "Контейнеры (docker compose ps)"
$r = Invoke-Compose -ComposeArgs @('ps', '--format', 'table', 'db', 'gotrue', 'postgrest', 'storage-api', 'kong', 'app', 'chat', 'worker', 'caddy')
$psText = ($r.Output | Out-String)
if ($psText -match 'Exit\s+(\d+)') { }
$running = ($r.Output | Select-String 'running|healthy').Count
Check "Сервисов запущено: $running" ($running -ge 8)

# --- Health-эндпоинты ---
Write-Step "Health-проверки"
try {
    $h = Invoke-RestMethod -Uri 'http://127.0.0.1:3000/api/health' -TimeoutSec 8
    Check "Приложение /api/health: status=$($h.status)" ($h.status -ne 'fail') "(см. dependencies)"
    if ($h.status -eq 'degraded') {
        foreach ($d in $h.dependencies) {
            if (-not $d.configured) { Write-Warn2 "$($d.name): not-configured (требует внешних credentials)" }
        }
    }
} catch { Check "Приложение /api/health" $false $_.Exception.Message }
try {
    # Kong/GoTrue /health отвечает {"name":"GoTrue","version":...} — успех = код 2xx, тело не проверяем
    $auth = Invoke-WebRequest -Uri 'http://127.0.0.1:8000/auth/v1/health' -UseBasicParsing -TimeoutSec 8
    Check "Kong/GoTrue /auth/v1/health: $($auth.Content)" ($auth.StatusCode -ge 200 -and $auth.StatusCode -lt 400)
} catch { Check "Kong/GoTrue /auth/v1/health" $false $_.Exception.Message }
try {
    $chat = Invoke-WebRequest -Uri 'http://127.0.0.1:3030/health' -UseBasicParsing -TimeoutSec 8 -ErrorAction Stop
    Check "Chat :3030/health" $true
} catch {
    # чат наружу не публикуется — проверяем внутри docker-сети; в app-образе нет wget, поэтому fetch Node 22
    $r2 = Invoke-Compose -ComposeArgs @('exec', '-T', 'app', 'node', '-e', "fetch('http://chat:3030/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))") -Quiet
    Check "Chat (внутри сети)" ($r2.ExitCode -eq 0)
}

# --- БД: версия, миграции, объём данных ---
Write-Step "База данных"
$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera', '-tAc', 'select version()') -Quiet
if ($r.ExitCode -eq 0 -and $r.Output) {
    $ver = ($r.Output | Select-Object -First 1)
    Check "PostgreSQL: $($ver.Substring(0, [Math]::Min(48, $ver.Length)))" $true
} else { Check "PostgreSQL доступен" $false }

$r = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera', '-tAc', 'select count(*) from supabase_migrations.schema_migrations') -Quiet
if ($r.ExitCode -eq 0) { Check "Применено миграций: $($r.Output[0])" $true } else { Check "Журнал миграций" $false }

# --- Worker: очередь outbox ---
Write-Step "Outbox-worker (очередь уведомлений)"
$q = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera', '-tAc', "select status, count(*) from public.outbox_events group by status order by status") -Quiet
if ($q.ExitCode -eq 0 -and $q.Output) {
    $q.Output | ForEach-Object { Write-Host "      outbox: $_" -ForegroundColor DarkGray }
    Check "Очередь outbox читается" $true
} else { Check "Очередь outbox" $false }
$dead = Invoke-Compose -ComposeArgs @('exec', '-T', 'db', 'psql', '-U', 'postgres', '-d', 'conditera', '-tAc', "select count(*) from public.outbox_events where status = 'dead'") -Quiet
if ($dead.ExitCode -eq 0 -and [int]($dead.Output[0]) -gt 0) {
    Write-Warn2 "dead-событий в очереди: $($dead.Output[0]) — см. last_error в outbox_events"
}

# --- Тома ---
Write-Step "Тома данных"
foreach ($v in @('conditera-db-data', 'conditera-storage-data', 'conditera-caddy-data')) {
    $sz = & docker system df --format '{{.Type}} {{.Size}}' 2>$null
    $exists = & docker volume inspect $v 2>$null
    Check "Том $v" ($LASTEXITCODE -eq 0)
}

Write-Host ""
if ($script:failures -gt 0) {
    Write-Err2 "Проверок не пройдено: $script:failures"
    Write-Host "Логи проблемного сервиса: docker compose --env-file .env.docker -f docker/compose.yml logs <service> --tail 50" -ForegroundColor Gray
    exit 1
}
Write-Ok "Все проверки состояния пройдены."

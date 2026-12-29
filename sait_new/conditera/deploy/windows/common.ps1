#Requires -Version 5.1
<#
.SYNOPSIS
    Общие функции для сценариев развёртывания Conditera на Windows 11 Pro.
.DESCRIPTION
    Подключается из остальных сценариев: . "$PSScriptRoot\common.ps1"
    Единая точка работы с compose: файл docker/compose.yml + .env.docker.
#>

$script:RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$script:ComposeFile = Join-Path $RepoRoot 'docker\compose.yml'
$script:EnvFile = Join-Path $RepoRoot '.env.docker'
$script:BackupDir = Join-Path $RepoRoot 'backups'

# --- Вывод ---
function Write-Step { param([string]$Message) Write-Host "==> $Message" -ForegroundColor Cyan }
function Write-Ok   { param([string]$Message) Write-Host "  OK  $Message" -ForegroundColor Green }
function Write-Warn2{ param([string]$Message) Write-Host "  !!  $Message" -ForegroundColor Yellow }
function Write-Err2 { param([string]$Message) Write-Host "  ERR $Message" -ForegroundColor Red }

# --- Окружение ---
function Get-RepoRoot { return $script:RepoRoot }
function Get-EnvFilePath { return $script:EnvFile }

function Test-DockerReady {
    try {
        $null = & docker info --format '{{.ServerVersion}}' 2>$null
        if ($LASTEXITCODE -ne 0) { return $false }
        return $true
    } catch { return $false }
}

function Assert-DockerReady {
    if (-not (Test-DockerReady)) {
        Write-Err2 "Docker недоступен. Запустите Docker Desktop и дождитесь статуса 'Running', затем повторите."
        Write-Host "      Проверка: docker info" -ForegroundColor Gray
        exit 1
    }
    $composeOk = $false
    try {
        $null = & docker compose version 2>$null
        $composeOk = ($LASTEXITCODE -eq 0)
    } catch { $composeOk = $false }
    if (-not $composeOk) {
        Write-Err2 "docker compose v2 не найден. Обновите Docker Desktop (Compose встроен с версии 4.x)."
        exit 1
    }
}

# Выполнить docker compose с нашим файлом и env-файлом
function Invoke-Compose {
    param(
        [Parameter(Mandatory=$true)][string[]]$ComposeArgs,
        [switch]$Quiet
    )
    $output = & docker compose --env-file $script:EnvFile -f $script:ComposeFile @ComposeArgs 2>&1
    $code = $LASTEXITCODE
    if (-not $Quiet -and $output) { $output | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray } }
    return @{ ExitCode = $code; Output = $output }
}

function Assert-ComposeExit {
    param([hashtable]$Result, [string]$Action)
    if ($Result.ExitCode -ne 0) {
        Write-Err2 "docker compose $Action завершился с ошибкой (код $($Result.ExitCode))."
        if ($Result.Output) { $Result.Output | Select-Object -Last 15 | ForEach-Object { Write-Host "      $_" -ForegroundColor DarkGray } }
        exit $Result.ExitCode
    }
}

# --- Чтение .env.docker (ключ=значение, без внешних зависимостей) ---
function Read-DotEnv {
    param([string]$Path = $script:EnvFile)
    $map = @{}
    if (Test-Path $Path) {
        foreach ($line in Get-Content -Path $Path -ErrorAction SilentlyContinue) {
            if ($line -match '^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$' -and -not $line.TrimStart().StartsWith('#')) {
                $map[$Matches[1]] = $Matches[2].Trim('"', "'")
            }
        }
    }
    return $map
}

# --- Генерация криптостойких секретов ---
function New-Secret {
    param([int]$Bytes = 48, [switch]$Hex)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $buf = New-Object byte[] $Bytes
    $rng.GetBytes($buf)
    $rng.Dispose()
    if ($Hex) { return ([System.BitConverter]::ToString($buf) -replace '-', '').ToLower() }
    return [System.Convert]::ToBase64String($buf).TrimEnd('=')
}

# Проверить наличие обязательных ключей в .env.docker
function Assert-RequiredEnv {
    $env = Read-DotEnv
    # Полный контракт docker/initdb/01-runtime-roles.sh + docker/compose.yml (все обязательные ${VAR:?}):
    # частичный .env.docker (от старой версии скрипта) должен падать ЗДЕСЬ,
    # а не на «docker compose up» с непонятной ошибкой initdb.
    $required = @(
        'JWT_SECRET', 'POSTGRES_PASSWORD',
        'CONDITERA_APP_DB_PASSWORD', 'CONDITERA_MIGRATOR_DB_PASSWORD',
        'GOTRUE_DB_PASSWORD', 'STORAGE_DB_PASSWORD', 'AUTHENTICATOR_DB_PASSWORD'
    )
    $missing = @()
    foreach ($k in $required) {
        if (-not $env[$k] -or $env[$k].Length -lt 8) { $missing += $k }
    }
    if ($missing.Count -gt 0) {
        Write-Err2 "В .env.docker отсутствуют или слишком коротки ключи: $($missing -join ', ')"
        Write-Host "      Сгенерируйте их через .\deploy\windows\deploy.ps1 -InitEnv" -ForegroundColor Gray
        exit 1
    }
}

# --- Ожидание здоровья сервисов ---
function Wait-HttpOk {
    param(
        [string]$Url,
        [string]$Pattern = '',
        [int]$TimeoutSec = 120,
        [string]$Name = $Url
    )
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            $resp = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
            $bodyOk = $true
            if ($Pattern -ne '') { $bodyOk = ($resp.Content -match $Pattern) }
            # 2xx/3xx = готов; 4xx (например 404) — маршрут сломан, готовностью не считается
            if ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400 -and $bodyOk) {
                Write-Ok "$Name отвечает"
                return $true
            }
        } catch { }
        Start-Sleep -Seconds 3
    }
    Write-Err2 "$Name не ответил за $TimeoutSec секунд"
    return $false
}

function Show-Summary {
    Write-Host ""
    Write-Host "Точки входа:" -ForegroundColor White
    Write-Host "  Приложение:      http://localhost:3000  (или SITE_ADDRESS через Caddy, порт 80)"
    Write-Host "  Supabase gateway: http://127.0.0.1:8000  (только с этой машины)"
    Write-Host "  PostgreSQL 17:    127.0.0.1:5432         (только с этой машины)"
    Write-Host ""
}

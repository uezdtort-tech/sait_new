#Requires -Version 5.1
<#
.SYNOPSIS
    Первоначальное развёртывание Conditera на целевой Windows 11 Pro.
.DESCRIPTION
    Проверяет Docker Desktop, создаёт .env.docker с сгенерированными секретами
    (если файла нет или указан -InitEnv), собирает образы, поднимает стек
    (db -> migrate -> gotrue/postgrest/storage/kong -> app/chat/worker -> caddy),
    ожидает health-гейты и сообщает итог.
.EXAMPLE
    .\deploy\windows\deploy.ps1                 # первый запуск (генерирует секреты)
    .\deploy\windows\deploy.ps1 -Seed           # + заполнить каталог демо-данными (идемпотентно)
    .\deploy\windows\deploy.ps1 -InitEnv        # пересоздать .env.docker (СТАРЫЕ СЕКРЕТЫ ЗАМЕНЯЮТСЯ)
#>
param(
    [switch]$InitEnv,
    [switch]$Seed,
    [string]$SiteAddress = 'localhost',
    [string]$AppUrl = ''
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\common.ps1"

Write-Host "=== Развёртывание Conditera (docker compose) ===" -ForegroundColor White
Assert-DockerReady

# --- 1. .env.docker: секреты ---
if (-not (Test-Path $EnvFile) -or $InitEnv) {
    if ($InitEnv -and (Test-Path $EnvFile)) {
        Write-Warn2 "-InitEnv: существующий .env.docker будет перезаписан (секреты заменены)."
        $copy = "$EnvFile.bak-$(Get-Date -Format 'yyyyMMddHHmmss')"
        Copy-Item $EnvFile $copy
        Write-Ok "Старый файл сохранён как $copy"
    }
    Write-Step "Создание .env.docker с новыми секретами"
    $jwt = New-Secret -Bytes 48
    $pgPass = New-Secret -Bytes 24 -Hex
    $appPass = New-Secret -Bytes 24 -Hex
    $migPass = New-Secret -Bytes 24 -Hex
    $cronSecret = New-Secret -Bytes 32 -Hex
    $tgSecret = New-Secret -Bytes 32 -Hex
    $siteUrl = if ($AppUrl) { $AppUrl } else { "http://$SiteAddress" }

    @(
        "# .env.docker — создан deploy.ps1 $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')"
        "# Секреты НЕ коммитятся в репозиторий. Храните файл в надёжном месте."
        ""
        "# --- Ядро ---"
        "JWT_SECRET=$jwt"
        "POSTGRES_PASSWORD=$pgPass"
        "CONDITERA_APP_DB_PASSWORD=$appPass"
        "CONDITERA_MIGRATOR_DB_PASSWORD=$migPass"
        "CRON_SECRET=$cronSecret"
        ""
        "# --- Адреса ---"
        "SITE_ADDRESS=$SiteAddress"
        "SITE_URL=$siteUrl"
        "API_EXTERNAL_URL=http://127.0.0.1:8000"
        "APP_URL=$siteUrl"
        ""
        "# --- Внешние провайдеры: пусто = явно не подключено (приложение честно помечает not-configured) ---"
        "# SMTP (почта: подтверждение регистрации, восстановление пароля, уведомления)"
        "SMTP_HOST="
        "SMTP_PORT=587"
        "SMTP_USER="
        "SMTP_PASS="
        "SMTP_FROM=Conditera <no-reply@conditera.ru>"
        "MAILER_AUTOCONFIRM=false"
        ""
        "# OAuth (Яндекс/VK/Google): заполните и установите *_ENABLED=true"
        "OAUTH_YANDEX_ENABLED=false"
        "YANDEX_CLIENT_ID="
        "YANDEX_CLIENT_SECRET="
        "OAUTH_VK_ENABLED=false"
        "VK_CLIENT_ID="
        "VK_CLIENT_SECRET="
        "OAUTH_GOOGLE_ENABLED=false"
        "GOOGLE_CLIENT_ID="
        "GOOGLE_CLIENT_SECRET="
        ""
        "# Telegram: токен от BotFather; без токена поллер не запускается (честное отключение)"
        "TELEGRAM_BOT_TOKEN="
        "TELEGRAM_WEBHOOK_SECRET=$tgSecret"
        "TELEGRAM_CHANNEL_ID="
        "TELEGRAM_ADMIN_CHAT_IDS="
        ""
        "# SMS: без провайдера канал остаётся не подключённым"
        "SMS_PROVIDER_URL="
        "SMS_PROVIDER_KEY="
        ""
        "# --- Демо-данные: 1 = создавать демо-аккаунты (только тестовые контуры!) ---"
        "SEED_DEMO_USERS=0"
    ) | Set-Content -Path $EnvFile -Encoding UTF8
    Write-Ok ".env.docker создан: $EnvFile"
} else {
    Write-Ok ".env.docker уже существует (секреты сохранены)"
}
Assert-RequiredEnv

# --- 2. Сборка образов ---
Write-Step "Сборка образов (conditera-app, conditera-worker)"
$r = Invoke-Compose -ComposeArgs @('build', 'app', 'chat', 'worker')
Assert-ComposeExit -Result $r -Action 'build'

# --- 3. Подъём стека: db -> migrate -> сервисы -> caddy ---
Write-Step "Запуск стека (db, migrate, supabase, app, chat, worker, caddy)"
$r = Invoke-Compose -ComposeArgs @('up', '-d', '--wait')
if ($r.ExitCode -ne 0) {
    Write-Warn2 "--wait сообщил о проблеме, проверяю по-состоянию..."
}

# --- 4. Health-гейты ---
Write-Step "Ожидание готовности сервисов"
$dbOk = Wait-HttpOk -Name 'Kong (auth/v1/health)' -Url 'http://127.0.0.1:8000/auth/v1/health'  -TimeoutSec 180
$appOk = Wait-HttpOk -Name 'Приложение (/api/health)' -Url 'http://127.0.0.1:3000/api/health' -TimeoutSec 180
$caddyOk = Wait-HttpOk -Name 'Caddy (порт 80)' -Url "http://$SiteAddress/" -TimeoutSec 60

if (-not ($dbOk -and $appOk)) {
    Write-Err2 "Стек не прошёл health-гейты. Диагностика:"
    Invoke-Compose -ComposeArgs @('ps') | Out-Null
    Write-Host "      docker compose --env-file .env.docker -f docker/compose.yml logs app db migrate" -ForegroundColor Gray
    exit 1
}

# --- 5. Опциональный сид (идемпотентный, каталог + демо-данные при SEED_DEMO_USERS=1) ---
if ($Seed) {
    Write-Step "Заполнение каталога (идемпотентный seed)"
    $r = Invoke-Compose -ComposeArgs @('run', '--rm', '-e', 'SEED_DEMO_USERS=1', 'app', 'node', 'scripts/seed.mjs')
    Assert-ComposeExit -Result $r -Action 'run seed'
    Write-Ok "Сид применён. Демо-аккаунты: пароль Demo1234! (СМЕНИТЬ или SEED_DEMO_USERS=0 в проде)"
}

Write-Host ""
Write-Ok "Развёртывание завершено."
Show-Summary
Write-Host "Проверка состояния: .\deploy\windows\status.ps1" -ForegroundColor Gray
Write-Host "Регламентные операции: update / backup / restore / rollback в deploy\windows\" -ForegroundColor Gray

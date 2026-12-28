#!/usr/bin/env bash
# Генератор .env.docker для целевого docker-стека Conditera: обязательные секреты
# создаются криптостойкими (openssl rand), шаблонные поля остаются пустыми для
# ручного заполнения провайдеров. Секреты остаются только на хосте (.env.docker в .gitignore).
# Usage: bash scripts/gen-docker-env.sh [--force]  — пишет .env.docker в текущем каталоге.
# ВАЖНО: вызовы openssl rand — прямые (без переменной опции): косвенное раскрытие
# -"$opt" в некоторых hardened-оболочках нейтрализуется, и секрет получался пустым.
set -euo pipefail

OUT=".env.docker"
if [ -e "$OUT" ] && [ "${1:-}" != "--force" ]; then
  echo "ОШИБКА: $OUT уже существует. Для перегенерации: bash scripts/gen-docker-env.sh --force" >&2
  exit 1
fi

JWT_SECRET="$(openssl rand -base64 48 | tr -d '\n')"
POSTGRES_PASSWORD="$(openssl rand -hex 24)"
APP_DB_PASSWORD="$(openssl rand -hex 24)"
MIGRATOR_DB_PASSWORD="$(openssl rand -hex 24)"
CRON_SECRET="$(openssl rand -hex 32)"
TELEGRAM_WEBHOOK_SECRET="$(openssl rand -hex 32)"
GOTRUE_DB_PASSWORD="$(openssl rand -hex 24)"
STORAGE_DB_PASSWORD="$(openssl rand -hex 24)"
AUTHENTICATOR_DB_PASSWORD="$(openssl rand -hex 24)"

# Контроль непустоты: пустой секрет в проде недопустим (приложение упадёт при старте — по замыслу)
for var in JWT_SECRET POSTGRES_PASSWORD APP_DB_PASSWORD MIGRATOR_DB_PASSWORD CRON_SECRET TELEGRAM_WEBHOOK_SECRET GOTRUE_DB_PASSWORD STORAGE_DB_PASSWORD AUTHENTICATOR_DB_PASSWORD; do
  if [ -z "${!var:-}" ]; then
    echo "ОШИБКА: секрет $var не сгенерирован (openssl вернул пустоту) — файл не создаётся" >&2
    exit 1
  fi
done

cat > "$OUT" <<EOF
# Сгенерировано scripts/gen-docker-env.sh $(date -u +%FT%TZ)
# Перезаписывать без нужды нельзя: POSTGRES_PASSWORD/пароли контуров завязаны на уже
# развёрнутую БД. Секреты не коммитить: .env.docker в .gitignore.
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
JWT_SECRET=${JWT_SECRET}
CONDITERA_APP_DB_PASSWORD=${APP_DB_PASSWORD}
CONDITERA_MIGRATOR_DB_PASSWORD=${MIGRATOR_DB_PASSWORD}
GOTRUE_DB_PASSWORD=${GOTRUE_DB_PASSWORD}
STORAGE_DB_PASSWORD=${STORAGE_DB_PASSWORD}
AUTHENTICATOR_DB_PASSWORD=${AUTHENTICATOR_DB_PASSWORD}
CRON_SECRET=${CRON_SECRET}
TELEGRAM_WEBHOOK_SECRET=${TELEGRAM_WEBHOOK_SECRET}

SITE_URL=http://localhost:8080
API_EXTERNAL_URL=http://localhost:8000
MAILER_AUTOCONFIRM=false
SMTP_ADMIN_EMAIL=noreply@conditera.ru

# Ключи Supabase Storage — заполнить после генерации:
#   JWT_SECRET из этого файла + node scripts/gen-storage-keys.mjs .env.docker
STORAGE_ANON_KEY=
STORAGE_SERVICE_KEY=

SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=Conditera <no-reply@conditera.ru>

YANDEX_CLIENT_ID=
YANDEX_CLIENT_SECRET=
VK_CLIENT_ID=
VK_CLIENT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=

TELEGRAM_BOT_TOKEN=
TELEGRAM_CHANNEL_ID=
TELEGRAM_ADMIN_CHAT_IDS=

SMS_PROVIDER_URL=
SMS_PROVIDER_KEY=
EOF

chmod 600 "$OUT"
echo "Готово: 9 обязательных секретов сгенерированы и проверены на непустоту → $OUT (chmod 600)." >&2

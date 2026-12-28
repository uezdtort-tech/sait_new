#!/usr/bin/env bash
# Генератор .env.staging для изолированного staging-контура Conditera.
# Отличия от production (gen-docker-env.sh):
#   - ВСЕ секреты генерируются заново и НИКОГДА не совпадают с production
#     (env-guard.mjs проверяет пересечения и падает при совпадении);
#   - проект compose = conditera-staging → свои тома db-data/storage-data;
#   - SITE_URL = https://staging.<домен> (или localhost:8081 для локальной проверки);
#   - MAILER_AUTOCONFIRM=false: staging проверяет реальный путь письма (SMTP ставится вручную).
# Usage: bash scripts/gen-staging-env.sh [--force] — пишет .env.staging в текущем каталоге (chmod 600).
set -euo pipefail

OUT=".env.staging"
if [ -e "$OUT" ] && [ "${1:-}" != "--force" ]; then
  echo "ОШИБКА: $OUT уже существует. Для перегенерации: bash scripts/gen-staging-env.sh --force" >&2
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

for var in JWT_SECRET POSTGRES_PASSWORD APP_DB_PASSWORD MIGRATOR_DB_PASSWORD CRON_SECRET TELEGRAM_WEBHOOK_SECRET GOTRUE_DB_PASSWORD STORAGE_DB_PASSWORD AUTHENTICATOR_DB_PASSWORD; do
  if [ -z "${!var:-}" ]; then
    echo "ОШИБКА: секрет $var не сгенерирован — файл не создаётся" >&2
    exit 1
  fi
done

cat > "$OUT" <<EOF
# Сгенерировано scripts/gen-staging-env.sh $(date -u +%FT%TZ)
# STAGING-контур: изолирован от production (другие секреты, тома, домен).
# Запуск: docker compose --project-name conditera-staging --env-file .env.staging up -d --build
# E2E:    BASE=https://staging.<домен> npm run test:e2e
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
JWT_SECRET=${JWT_SECRET}
CONDITERA_APP_DB_PASSWORD=${APP_DB_PASSWORD}
CONDITERA_MIGRATOR_DB_PASSWORD=${MIGRATOR_DB_PASSWORD}
GOTRUE_DB_PASSWORD=${GOTRUE_DB_PASSWORD}
STORAGE_DB_PASSWORD=${STORAGE_DB_PASSWORD}
AUTHENTICATOR_DB_PASSWORD=${AUTHENTICATOR_DB_PASSWORD}
CRON_SECRET=${CRON_SECRET}
TELEGRAM_WEBHOOK_SECRET=${TELEGRAM_WEBHOOK_SECRET}

SITE_URL=http://localhost:8081
API_EXTERNAL_URL=http://localhost:8001
MAILER_AUTOCONFIRM=false
SMTP_ADMIN_EMAIL=staging@conditera.ru

# Ключи Supabase Storage — JWT с role anon/service, подписанные JWT_SECRET ЭТОГО контура:
#   node scripts/gen-storage-keys.mjs .env.staging
STORAGE_ANON_KEY=
STORAGE_SERVICE_KEY=

SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=Conditera Staging <staging@conditera.ru>

OAUTH_YANDEX_ENABLED=false
OAUTH_VK_ENABLED=false
OAUTH_GOOGLE_ENABLED=false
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
echo "Готово: staging-секреты сгенерированы (9 обязательных) → $OUT (chmod 600)." >&2
echo "Проверка изоляции от production: node scripts/runtime/env-guard.mjs" >&2

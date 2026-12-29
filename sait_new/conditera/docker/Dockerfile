# Conditera application image: Next.js standalone + миграции в миграционном контуре.
# Сборка: docker build -f docker/Dockerfile -t conditera-app ..
FROM node:22-bookworm-slim AS builder
WORKDIR /build
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx next build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOST=0.0.0.0
# standalone-сервер и статика
COPY --from=builder /build/.next/standalone ./
COPY --from=builder /build/.next/static ./.next/static
COPY --from=builder /build/public ./public
# миграции, сид и runtime-скрипты (контур conditera_migrator)
COPY --from=builder /build/supabase/migrations ./supabase/migrations
COPY --from=builder /build/scripts/runtime ./scripts/runtime
COPY --from=builder /build/scripts/seed.mjs ./scripts/seed.mjs
COPY --from=builder /build/scripts/rag-index.mjs ./scripts/rag-index.mjs
# chat-сервис
COPY --from=builder /build/services ./services
# telegram-poller (опциональный compose-профиль "telegram", localhost-развёртывание без webhook)
COPY --from=builder /build/mini-services ./mini-services
# pg-клиент для миграций уже в node_modules standalone
EXPOSE 3000
# Приложение стартует ТОЛЬКО после healthcheck db (compose depends_on).
# Миграции выполняются в контуре conditera_migrator; сида в production нет (DEMO_SEED=0).
# ВАЖНО: миграции строго ДО старта сервера — прежний `db-migrate && chat & exec server`
# из-за приоритета `&` запускал миграции параллельно с сервером: на чистом деплое сервер
# поднимался до применения миграций, а провал миграций не останавливал контейнер.
CMD ["sh", "-c", "node scripts/runtime/db-migrate.mjs && { node services/chat/index.mjs & } && exec node server.js"]

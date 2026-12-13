# Conditera / «Уездный кондитер»

Маркетплейс авторских десертов и праздничных услуг. Основной web-контур по ТЗ редакции 3.1 и мастер-промпту 4.0: роли и RBAC, каталог, заказы с **прямым расчётом покупатель↔кондитер (СБП) и раздельным подтверждением**, лояльность, маркетплейс рецептов, realtime-чат поддержки, собственная подсистема уведомлений, RAG на pgvector, единый AI-ассистент с голосом.

## Быстрый старт (среда без Docker — проверено)

```bash
npm install
cp .env.example .env.local        # JWT_SECRET обязателен
npm run db:bootstrap              # PostgreSQL 17 + pgvector в runtime/
npm run db:migrate                # supabase/migrations — канонический источник схемы
npm run db:seed                   # идемпотентные сиды
npm run build
node scripts/runtime/services-start.mjs   # app :3000 + chat :3030 + outbox-worker
curl http://127.0.0.1:3000/api/health
```

Демо-аккаунты (пароль `Demo1234!`): `anna@conditera.ru` (кондитер), `client@conditera.ru` (покупатель), `admin@conditera.ru`, `moderator@conditera.ru`, `support@conditera.ru`, `partner@conditera.ru`.

## Приёмка

```bash
node scripts/e2e-demo.mjs          # полный цикл заказа с прямым расчётом — 21 проверка
node scripts/rag-index.mjs && node scripts/rag-acceptance.mjs   # RAG: 36 контрольных проверок
npx eslint src/ && npx tsc --noEmit && npm run build
```

## Документация

- [docs/RUNBOOK.md](docs/RUNBOOK.md) — развёртывание с нуля (≤30 минут), диагностика, бэкап/restore
- [docs/DATABASE.md](docs/DATABASE.md) — схема, инварианты, объёмы сидов
- [docs/ROLES.md](docs/ROLES.md) — матрица роль × permission
- [docs/adr/0001-single-stack.md](docs/adr/0001-single-stack.md), [docs/adr/0002-auth-adapter.md](docs/adr/0002-auth-adapter.md)
- [docs/BACKLOG-REGISTRY.md](docs/BACKLOG-REGISTRY.md) — полный реестр объёма ТЗ (реализовано/перенесено/отклонения среды)
- [docs/reports/STAGE-REPORTS.md](docs/reports/STAGE-REPORTS.md) — доказательные отчёты по каждому этапу
- docker-compose.yml + Caddyfile + Dockerfile×3 — целевая среда с Supabase-стеком

## Стек

Next.js 16 (App Router, TS strict, `any` запрещён) · Tailwind CSS 4 · PostgreSQL 17 + pgvector (одна БД `conditera`) · Supabase CLI migrations · socket.io :3030 через gateway · outbox-worker · Caddy. Деньги — только integer копейки. Escrow/YooKassa — выключенные будущие адаптеры. Секреты — только в `.env.local`.

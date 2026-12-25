# План публикации Conditera (безопасный, поэтапный)

Составлен по фактическому состоянию инфраструктуры; секреты в документ не включены.

## Установленные факты

| Вопрос | Ответ |
|---|---|
| Production repository | `github.com/uezdtort-tech/sait_new` (публичный) |
| Ветки | `main` и `feat/mvp-order-flow` — **обе на коммите `1b9a660`** (рабочая разработка не опубликована) |
| Deployment-механизм | self-hosted Docker-стек: `conditera/docker/compose.yml` (postgres:17, Supabase GoTrue + PostgREST + Storage + Kong, app, chat, worker) + `Caddyfile` (TLS conditera.ru) |
| Хост | `conditera.ru` → 185.218.111.176 (DNS жив; HTTP из песочницы разработки к этому IP заблокирован — фактический commit сайта напрямую не определяется) |
| Production-БД | PostgreSQL 17 в контейнере compose (том `db-data`), схема через `db:migrate`, контур migrator |
| Переменные окружения | `.env.docker` на хосте (compose) + секреты провайдеров; в репозитории только шаблоны `.env.example` / `.env.production.example` — секреты вне Git ✓ |

## Состояние к публикации (локальная ветка feat/mvp-order-flow)

`d806756` (перенос блоков 1-2-6-7) + последующие коммиты этой итерации. Всё проверено:
unit, payment-guards, полный сценарий двух ролей, Playwright desktop+mobile, RAG-приёмка.

## Безопасный порядок публикации

1. **Не merge в main.** Публикуем ветку: `git push origin feat/mvp-order-flow` (нужен действующий
   токен с правом push; токен из предыдущего сообщения GitHub отклоняет — 401 Bad credentials).
2. **CI на push**: `.github/workflows/tests.yml` прогонит typecheck/lint/build/unit/guards/flow/
   Playwright/RAG на сервис-контейнере pgvector/pgvector:pg17. Красный CI = публикация
   приостанавливается.
3. **Ревью владельцем** диффа `1b9a660..feat/mvp-order-flow`.
4. **Merge в main только по явному разрешению владельца** (быстрый merge или squash — решить
   владельцу; история feat-ветки содержательна, рекомендуется merge commit).
5. **Деплой на VPS** (только владелец, с его секретами):
   ```bash
   git fetch && git checkout main && git pull
   docker compose --env-file .env.docker build app
   docker compose --env-file .env.docker up -d --wait app
   # миграции применяются контейнером app в контуре conditera_migrator
   curl -s http://127.0.0.1:3000/api/health   # ожидаем ok (degraded без SMTP — норма)
   ```
6. **Откат**: предыдущий образ остаётся локальным (`docker images`), `compose up -d app`
   после `git checkout 1b9a660` возвращает рабочее состояние.
7. **Запрещено**: пуш секретов/`.env*`, перенос тестовых данных seed в production-БД,
   destructive-миграции, замена production-БД локальной.

## Что НЕ установлено из песочницы

- Валидность push-токена (предоставленный PAT отклонён GitHub: 401 Bad credentials —
  истёк, отозван или не выдан доступ к `uezdtort-tech/sait_new`).
- Фактический commit опубликованного сайта и содержимое `.env.docker` на VPS —
  недоступны из этой среды; подтвердить владельцем.
- Запуск GitHub Actions — после первого успешного push (workflow уже в ветке).

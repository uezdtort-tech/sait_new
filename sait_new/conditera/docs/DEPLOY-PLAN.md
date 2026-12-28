# План публикации Conditera (безопасный, поэтапный)

Составлен по фактическому состоянию инфраструктуры; секреты в документ не включены.

## Установленные факты

| Вопрос | Ответ |
|---|---|
| Production repository | `github.com/uezdtort-tech/sait_new` (публичный) |
| Ветки | `main` и `feat/mvp-order-flow` — **обе на коммите `1b9a660`** (рабочая разработка не опубликована) |
| Deployment-механизм | self-hosted Docker-стек: `conditera/docker/compose.yml` (postgres:17 + initdb-контур ролей, Supabase GoTrue + PostgREST + Storage + Kong, app, chat, worker, caddy) + `docker/Caddyfile` (TLS conditera.ru); корневой `docker-compose.yml` — include-шимм |
| Хост | `conditera.ru` → 185.218.111.176 (DNS жив; HTTP из песочницы разработки к этому IP заблокирован — фактический commit сайта напрямую не определяется) |
| Production-БД | PostgreSQL 17 в контейнере compose (том `db-data`), схема через `db:migrate`, контур migrator |
| Переменные окружения | `.env.docker` на хосте (compose; генерация `scripts/gen-docker-env.sh` — 9 обязательных секретов, chmod 600, контроль непустоты) + секреты провайдеров; в репозитории только шаблоны `.env.example` / `.env.production.example` / `.env.docker.example` — секреты вне Git ✓ (`.env.docker` в .gitignore) |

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
   # Генерация/проверка окружения (если ещё нет): bash scripts/gen-docker-env.sh
   # Вариант 1 — ручной:
   docker compose --env-file .env.docker build app chat worker
   docker compose --env-file .env.docker up -d --wait
   curl -s http://127.0.0.1:3000/api/health   # ожидаем ok (degraded без SMTP — норма)
   # Вариант 2 — через workflow: .github/workflows/deploy.yml (workflow_dispatch, confirm=deploy,
   # self-hosted runner): pre-deploy дамп → build → up --wait → health-ворота → автооткат.
   ```
6. **Откат**: `bash docker/rollback.sh` — перезапуск app/chat/worker с предыдущим образом
   (без git-операций; миграции БД автоматически не откатываются; pre-deploy дамп — в backups/).
   Дрилл чистого развёртывания (initdb-роли + миграции на пустой БД под conditera_migrator)
   выполнен 2026-12-28: 73 таблицы public, 32 миграции, auth-схема — без seed.
7. **Запрещено**: пуш секретов/`.env*`, перенос тестовых данных seed в production-БД,
   destructive-миграции, замена production-БД локальной.

## Что НЕ установлено из песочницы

- Валидность push-токена (предоставленный PAT отклонён GitHub: 401 Bad credentials —
  истёк, отозван или не выдан доступ к `uezdtort-tech/sait_new`).
- Фактический commit опубликованного сайта и содержимое `.env.docker` на VPS —
  недоступны из этой среды; подтвердить владельцем.
- Запуск GitHub Actions — после первого успешного push (workflow уже в ветке).

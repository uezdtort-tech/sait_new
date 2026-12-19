# Conditera — production-чеклист

Статус сборки: `npx next build` зелёная, `eslint` 0 ошибок, e2e авторизации и OAuth-провайдеров — все сценарии зелёные (см. `scripts/e2e-auth.cjs`, `scripts/e2e-oauth.cjs`).

## 1. Что уже сделано для production

- **Секреты.** `JWT_SECRET` в production обязателен: без него (или короче 16 символов) процесс падает на старте с внятной ошибкой — dev-подстановка исключена. Исключение для локальной отладки — `CONDITERA_ALLOW_DEV_SECRET=1`.
- **Заголовки безопасности.** `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` на всех маршрутах (`next.config.ts`), `poweredByHeader` выключен.
- **SEO.** `/robots.xml`-аналог `/robots.txt` (`src/app/robots.ts`) и динамический `/sitemap.xml` (`src/app/sitemap.ts`): публичные маршруты + до 2000 активных товаров из БД; служебные маршруты (`/api`, кабинет, каталог кондитера, чекаут) закрыты от обхода.
- **Демо-данные.** `SEED_DEMO_USERS=0` — сид не создаёт демо-аккаунты с общим паролем. Для витрины ZCode Sites демо-пользователи создаются (нужны для входа).
- **OAuth.** Провайдеры без ключей честно помечены «не настроен»; автосвязка аккаунтов по email запрещена; PKCE (VK, Google) и nonce (Google) проверяются — покрыто e2e.
- **Деплой-пакет.** `stage/` — standalone-сборка + собственный PostgreSQL 17 + pgvector; `start.sh` поднимает БД → миграции → сид → RAG-индекс → Next.js; пакет проверен `zcode-site check` (live, HTTP 200).

## 2. Что заполнить перед публичным запуском

1. `JWT_SECRET` (`openssl rand -base64 48`) и `APP_URL` прод-домена — см. `.env.production.example`.
2. OAuth-приложения Яндекс ID / VK ID / Google: redirect URI `{APP_URL}/api/auth/oauth/<provider>/callback`, ключи в env.
3. `SEED_DEMO_USERS=0`, пароли реальных администраторов выдать через регистрацию + назначение роли `super_admin`.
4. SMTP-провайдер для писем подтверждения/восстановления: в dev-среде одноразовый токен восстановления возвращается в ответе API (честно помечено); в проде подключить реальную доставку и убрать dev-выдачу токена.
5. Реальные ключи платёжного провайдера: оплата работает в тестовом контуре с честным состоянием «платёж ожидает подтверждения».

## 3. Известные ограничения (честные состояния, не заглушки)

- Парольная верификация email и восстановление пароля: без SMTP письмо не уходит; токен восстановления в dev-режиме выдаётся в ответе API и помечен как dev-механизм.
- Оплата — тестовый контур подтверждения платежа; в БД ведётся аудит и состояния заказов по полному процессу ТЗ.
- Доля сквозных проверок по ролям: клиент/кондитер/модератор/поддержка покрыты e2e; остальные роли (30 из ТЗ §2.1) имеют права и сценарии в RBAC-матрице, их интерфейсы наращиваются по стадии №5.

## 4. Telegram-контур (после деплоя)

1. Заполнить `TELEGRAM_BOT_TOKEN` (BotFather), `TELEGRAM_WEBHOOK_SECRET` (`openssl rand -hex 32`), `TELEGRAM_CHANNEL_ID` (бот — админ канала), `TELEGRAM_ADMIN_CHAT_IDS`.
2. Установить webhook (режим B): `POST {APP_URL}/api/telegram/setup-webhook` с `X-Cron-Secret` или админ-JWT — роут сделает getMe + setWebhook + setMyCommands + тест в канал. Long-polling воркер (`mini-services/telegram-poller`, режим A) одновременно с webhook НЕ держать.
3. Проверки: `/start`, `/help`, `/track UK-…`, привязка Профиль → «Привязать Telegram» → `/link КОД`, вопрос без команды → ответ по базе знаний; мок-тест логики без токена — `node scripts/test-telegram-flow.cjs` (все 29 проверок зелёные).
4. Auto-post канала: `POST {APP_URL}/api/channel/auto-post` по расписанию (host-crontab `*/30 * * * *` с `X-Cron-Secret: $CRON_SECRET`), идемпотентно по `telegram_message_id`.

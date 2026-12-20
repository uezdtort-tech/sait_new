# ROLES.md — матрица роль × permission

Источник истины: таблицы `roles`, `permissions`, `role_permissions` (сид `scripts/seed.mjs`). Серверная проверка — `can(user, permission)` в `src/lib/rbac.ts`, вызывается в каждом изменяющем API-роуте. JWT не является источником прав: роли читаются из БД на каждом действии. Назначение ролей — только уполномоченный администратор (`users.grant_role`) с записью в `audit_log`.

## Разрешения (40)

| Slug | Назначение |
|---|---|
| catalog.create / publish / pause / delete_own | lifecycle собственных карточек |
| catalog.moderate | модерация карточек |
| orders.create / read_assigned / accept / reject | цикл заказа |
| orders.change_stage / handoff | производство и передача |
| orders.report_payment | заявление покупателя о прямом переводе |
| orders.confirm_payment | подтверждение получения денег кондитером |
| finance.read_own / payout.request / payout.approve / refund.process | финансы |
| loyalty.accrue / redeem / partner.api | бонусные операции |
| recipes.create / publish / purchase | маркетплейс рецептов |
| reviews.create / moderate | отзывы |
| support.read_threads / reply | поддержка |
| users.suspend / users.grant_role | управление пользователями |
| audit.read / notifications.admin / knowledge.admin / admin.panel | служебные |
| moderation.review / hide / restore | споры и контент |
| cms.edit / cms.publish | контент |
| ai.use / chat.use | ассистент и чат |
| builder.manage | словарь конструктора (админ) |
| builder.offer | заявки конструктора и предложения (conditer/studio) |

## Матрица (ключевые роли; полный список — 30 ролей в БД)

| Роль | Разрешения (сокр.) |
|---|---|
| guest | ai.use |
| client | orders.create/read_assigned/report_payment, recipes.purchase, reviews.create, loyalty.redeem, finance.read_own, ai.use, chat.use, catalog.create (индивидуальный проект) — проект из конструктора создаётся под orders.create |
| conditer | catalog.create/pause/delete_own, orders.accept/reject/change_stage/handoff/confirm_payment/read_assigned, recipes.create/publish, payout.request, finance.read_own, ai.use, chat.use |
| studio | всё как conditer + catalog.publish |
| corporate_client / event_organizer / food_service | orders.create/read_assigned/report_payment, finance.read_own, ai.use, chat.use |
| supplier / wholesaler | catalog.create/publish, orders.read_assigned, finance.read_own, ai.use, chat.use |
| courier / pickup_point | orders.read_assigned, orders.handoff, ai.use, chat.use |
| venue_owner / animator_agency / recreation_center / kids_club | catalog.create, orders.read_assigned, ai.use, chat.use |
| moderator | catalog.moderate, reviews.moderate, moderation.review/hide/restore, audit.read, ai.use, chat.use |
| support | support.read_threads/reply, orders.read_assigned, ai.use, chat.use |
| admin | catalog.moderate, reviews.moderate, users.grant_role/suspend, audit.read, notifications.admin, payout.approve, admin.panel, moderation.review, support.* |
| super_admin | все 40 разрешений |
| loyalty_partner | partner.api, loyalty.accrue/redeem, finance.read_own, ai.use, chat.use (роль partner объединена с ней по ТЗ §2.1) |
| ai_assistant | ai.use, chat.use — системный исполнитель автоматизации, не человеческий аккаунт (ТЗ §2.1) |
| quality_inspector / inspector / certification_agent / nutritionist / blogger / copywriter / taster / recipe_developer / franchisee | сценарные наборы согласно ТЗ (см. seed.mjs) |

## Инварианты

1. Активный контекст роли (`profiles.active_role_context`) — UX-переключатель; переключение доступно только на назначенные роли и журналируется.
2. Клиентские проверки прав — только для скрытия кнопок; безопасность — серверная.
3. Смена назначения роли — только администратор, с аудитом.

# DATABASE.md — актуальная схема Conditera

**БД:** PostgreSQL 17.6 (логическая БД `conditera`, один кластер). RAG — pgvector 0.8.1 в той же БД.
**Канонический источник схемы:** `supabase/migrations/*.sql` (Supabase CLI convention). Механизм применения — `npm run db:migrate` (тот же формат регистрации версий, что и CLI: `supabase_migrations.schema_migrations`).

## Применённые миграции

| Версия | Файл | Содержимое |
|---|---|---|
| 20261213000001 | core_rbac.sql | Схема auth (users/refresh_tokens/sessions, auth.uid()), profiles, roles/permissions/role_permissions, user_roles, организации (organizations, branches, members, member_permissions), audit_log, rate_limit_buckets, domain_events, outbox_events |
| 20261213000002 | catalog.sql | categories (дерево 2 уровней), fillings, products, product_fillings, menu_items, reviews, product_ratings + триггер пересчёта рейтинга |
| 20261213000003 | orders_finance.sql | orders (машина состояний через `order_transition_allowed()`), order_items, order_status_history, direct_settlements, commission_rules, payouts, financial_ledger_entries, escrow_holds (выключенная capability) |
| 20261213000004 | recipes_loyalty.sql | recipes, recipe_purchases, partners, loyalty_accounts, loyalty_transactions, `loyalty_apply()` (идемпотентно, без минуса) |
| 20261213000005 | chat_notifications.sql | chat_threads, chat_messages, notification_templates, notification_preferences, notification_provider_configs, notification_deliveries, in_app_notifications |
| 20261213000006 | rag_ai.sql | knowledge_sources/documents/document_versions/chunks (+tsvector)/embeddings (vector(384), HNSW)/acl/jobs/feedback/retrieval_logs; ai_conversations/messages/tool_calls/feedback; voice_sessions/consents |
| 20261213000007 | rls.sql | RLS на 30+ таблицах, политики для anon/authenticated/service_role |

## Деньги

Все суммы — `bigint` в копейках (`*_minor`), currency `char(3)`. Float/double для денег запрещены. Корректировки ledger — только компенсирующие проводки (`financial_ledger_entries.idempotency_key unique`).

## Ключевые инварианты

1. **Машина состояний заказа** — `public.order_transition_allowed(from, to)`; переходы `new → awaiting_payment → payment_reported → payment_confirmed → in_progress → ready → delivering/direct completed → completed` (+ `cancelled/rejected/disputed`).
2. **Прямой расчёт**: «Я оплатил» покупателя создаёт `payment_reported` (заявление, не факт); `payment_confirmed` ставит только кондитер (владелец, право `orders.confirm_payment`); повтор — конфликт `SETTLEMENT_ALREADY_CONFIRMED`.
3. **Outbox**: событие пишется в той же транзакции, что и изменение; worker доставляет с идемпотентным ключом.
4. **Лояльность**: `loyalty_apply()` атомарен, идемпотентен, не уходит в минус.
5. **RLS**: политики для `anon/authenticated/service_role`; `service_role` — полный серверный доступ, приложение работает через серверный контур.

## Объёмы сидов (идемпотентный `scripts/seed.mjs`)

| Группа | Объём | Примечание |
|---|---|---|
| roles / permissions / матрица | 30 / 40 / 202 | Матрица расширена сверх «~60» мастер-промпта ради покрытия 30 ролей полного ТЗ (зафиксировано в реестре) |
| categories | 34 | 8 корней + 26 подкорней |
| fillings | 46 | с аллергенами и price_factor |
| menu_items | 26 | header/footer/cabinet |
| products | 12 | витринные dev-товары, SVG-иллюстрации |
| recipes | 3 | маркетплейс рецептов |
| knowledge | 2 источника / 8 документов | FAQ платформы + пищевая безопасность |
| users | 8 | demo-аккаунты (см. RUNBOOK) |

## Проверка

```bash
npm run db:status     # running + version
npm run db:migrate    # "схема актуальна" при повторе
npm run db:seed       # повтор не дублирует данные (проверено двукратным запуском)
```

## Приложения редакции 2026-12-15 (миграции 20261215000001–000002)

- `public.products.sugar_substitutes text[]` — опциональные сахарозаменители (кондитер указывает при заполнении; в карточке выводятся чипом и во вкладке «Состав»).
- `public.media` — загруженные изображения товаров (bytea ≤ 4 МБ, png/jpeg/webp/gif), раздача `GET /api/media/[id]`; `photos` карточки — массив до 10 URL, главное = первое.
- `auth.identities` — OAuth-идентичности (yandex/vk/google), unique(provider, provider_user_id); автосвязка по email запрещена (ТЗ §9.4).
- Матрица RBAC: сид синхронизирует `role_permissions` (201 строк; `catalog.create` исключён у роли client — покупатель не создаёт карточки).

## Cake Builder (миграция 20261220000000, ТЗ §3.5–3.6)

- `cake_components` — словарь конструктора: kind (shape/base/filling/soaking/coating/style/decor), slug, name, price_minor + price_unit (fixed/per_kg), allergens[], is_active. Демо-словарь засеян миграцией; управление — админ-панель (builder.manage).
- `cake_projects` — проект изделия (Cake Project): все поля ТЗ §3.5 (тип/повод/дата/гости, форма/ярусы/вес, основа/начинка/пропитка/покрытие, палитра/стиль, надпись, decorations jsonb ≤5 элементов с позицией/масштабом/поворотом/описанием, dietary, бюджет, город/адрес/способ/окно, ref_urls, comment), estimate_minor — ориентировочная стоимость (не финальная), status: submitted → offer_received → accepted/declined/cancelled; accepted фиксирует assigned_conditer_id и order_id.
- `cake_offers` — предложения исполнителей: price/composition/lead_days/delivery_terms/notes, status sent/accepted/declined/withdrawn. Триггер `cake_offers_immutable` запрещает менять цену/состав/срок задним числом (ТЗ §3.6: история переговоров не переписывается). Лимит предложений на заявку — 5 (`CAKE_OFFER_LIMIT`).

API: `/api/builder/components|projects|inbox|offers|offers/[id]/decision`, админ — `/api/admin/cake-components`, `/api/admin/users`, `/api/admin/panel` (аудит/модерация).

-- Гранты пользовательского контура (authenticated/anon) — для настоящего PostgREST/GoTrue-доступа.
-- Границы данных задаёт RLS (политики уже в схеме); без грантов контур fail-closed (permission denied).
-- Служебные таблицы (audit_log, outbox_events, роли, права, выплаты, леджер) НЕ выдаются.
grant select, insert, update, delete on public.profiles, public.user_roles,
  public.orders, public.order_items, public.order_status_history, public.direct_settlements,
  public.products, public.product_ratings, public.reviews, public.recipes, public.recipe_purchases,
  public.favorites, public.loyalty_accounts, public.loyalty_transactions,
  public.in_app_notifications, public.notification_deliveries, public.notification_preferences,
  public.organizations, public.organization_members, public.organization_branches, public.organization_member_permissions,
  public.cake_projects, public.cake_offers,
  public.ai_conversations, public.ai_messages, public.chat_threads, public.chat_messages,
  public.telegram_user_links, public.voice_sessions, public.voice_consents, public.newsletter_subscriptions
to authenticated;

grant select on public.profiles, public.products, public.product_ratings, public.reviews,
  public.recipes, public.categories, public.menu_items, public.fillings,
  public.cake_components, public.roles, public.permissions, public.media, public.product_fillings
to anon;

-- 20270101000004_wish_history.sql
-- История желаний (ТЗ §6.3): сохранять прикреплённые референсы, уточняющий диалог
-- и снимок результата подбора, чтобы покупатель мог вернуться к желанию,
-- повторно продолжить его или повторить подбор после изменения условий.
-- Миграция аддитивная: только новые nullable/default-колонки, данные не затрагиваются.
alter table public.wishes add column if not exists refs jsonb not null default '[]'::jsonb;
alter table public.wishes add column if not exists clarify_q text;
alter table public.wishes add column if not exists clarify_a text;
alter table public.wishes add column if not exists result jsonb;

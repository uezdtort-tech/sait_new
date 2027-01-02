-- Управление связями «компонент конструктора ↔ производственная карта» из админ-интерфейса.
--
-- 20270107000000 создал cake_component_recipes с политикой только на чтение
-- (cake_component_recipes_read → conditera_app). Связи формируются миграцией/сидом,
-- но для коммерческой эксплуатации администратор должен привязывать/отвязывать карты
-- через API с правом builder.manage — запись идёт от runtime-роли conditera_app
-- (входит в service_role). Без политики записи RLS блокирует INSERT/DELETE:
-- «new row violates row-level security policy» (проверено на живой БД).
--
-- Паттерн совпадает с 20270106000000_procurement: одна политика rls_service_role_all
-- на все команды для service_role; члены роли (conditera_app) наследуют действие.
-- Гранты CRUD повторяются явно — идемпотентно и независимо от default privileges.

drop policy if exists rls_service_role_all on public.cake_component_recipes;
create policy rls_service_role_all on public.cake_component_recipes
  for all to service_role using (true) with check (true);

grant select, insert, update, delete on public.cake_component_recipes to conditera_app;

comment on policy rls_service_role_all on public.cake_component_recipes is
  'Административное управление связями компонент ↔ карта (builder.manage); чтение разрешено всем контурам приложения';

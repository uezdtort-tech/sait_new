-- Дополнение UPDATE-гранта auth.users для runtime-контура: колонки протокола восстановления пароля
-- (recovery-токен выставляется только auth-контуром приложения, владелец таблицы — conditera_migrator).
grant update (recovery_token_created_at, recovery_sent_at, confirmation_sent_at) on auth.users to conditera_app;

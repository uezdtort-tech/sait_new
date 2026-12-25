-- SELECT на колонки протокола восстановления (resetPassword фильтрует по recovery_token_created_at).
grant select (recovery_token_created_at, recovery_sent_at) on auth.users to conditera_app;

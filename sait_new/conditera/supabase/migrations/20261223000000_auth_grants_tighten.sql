-- Штрих к разделению привилегий: GoTrue-специфичный флаг SSO runtime-контуру не нужен.
revoke select (is_sso_user) on auth.users from conditera_app;

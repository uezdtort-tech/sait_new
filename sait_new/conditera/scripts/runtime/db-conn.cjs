// Единая строка подключения ADMIN-контура для E2E/диагностики (CommonJS-версия).
// Контур берётся из окружения (BASE/staging/Docker), а не из hardcoded dev-строки:
// случайная проверка staging-скриптом dev-БД исключена.
// dev-песочница — trust-аутентификация на 127.0.0.1 (пароль не задаётся).
function adminConnString() {
  const host = process.env.PGHOST || '127.0.0.1';
  const port = process.env.PGPORT || '5432';
  const db = process.env.PGDATABASE || 'conditera';
  const user = process.env.PGSUPERUSER || 'postgres';
  const pw = process.env.PGPASSWORD || process.env.POSTGRES_PASSWORD || '';
  return pw
    ? `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pw)}@${host}:${port}/${db}`
    : `postgresql://${encodeURIComponent(user)}@${host}:${port}/${db}`;
}

module.exports = { adminConnString };

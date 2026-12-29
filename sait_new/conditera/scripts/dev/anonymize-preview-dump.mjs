#!/usr/bin/env node
// Обезличенный preview-дамп Conditera (ТЗ: отдельный обезличенный backup для восстановления
// preview; резервные копии рабочей БД в Git не попадают).
//
// Полный путь (§3): исходный дамп → восстановление в ИЗОЛИРОВАННУЮ БД → обезличивание
// (все связанные таблицы: auth.*, profiles, organizations, orders, журналы) → валидация
// → pg_dump → backups/preview-seed.sql.gz → удаление изолированной БД.
//
// Критерий демо-аккаунтов: фиксированные UUID из scripts/seed.mjs (11111111-…88888888).
// Демо-аккаунты остаются как есть (фиктивные email @conditera.ru, пароль Demo1234!) —
// иначе preview теряет функциональные витрины. Все прочие пользователи/организации —
// e2e-остатки: email → user-<id>@example.com, пароль → Demo1234!, ФИО/телефоны/адреса/ИНН → generic.
//
// Чувствительные значения нигде не печатаются (только счётчики и маскированные примеры).
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { dbConfig, PROJECT_ROOT } from '../runtime/env.mjs';
import bcrypt from 'bcryptjs';

const ANON_DB = 'conditera_anon_tmp';
const OUT = resolve(PROJECT_ROOT, 'backups', 'preview-seed.sql.gz');
const cfg = dbConfig();

// Демо-UUID из seed.mjs — единственные «живые» аккаунты preview
const DEMO_IDS = [
  '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222',
  '33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444',
  '55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666',
  '77777777-7777-4777-8777-777777777777', '88888888-8888-4888-8888-888888888888',
];

function psql(args, { db = 'postgres', input = null } = {}) {
  return execFileSync(resolve(cfg.pgBin, 'psql'),
    ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', ...args],
    { encoding: 'utf8', input, maxBuffer: 512 * 1024 * 1024 });
}
// Админ-подключение (CREATE/DROP DATABASE) и подключение к изолированной БД — разные
const qAdmin = (sql) => psql(['-c', sql], { db: 'postgres' });
const q = (sql) => psql(['-c', sql], { db: ANON_DB });

// ---------- 1. источник ----------
function pickSource() {
  if (process.argv[2]) return resolve(process.argv[2]);
  const rb = resolve(cfg.logDir, '..', 'backups');
  if (existsSync(rb)) {
    const dumps = readdirSync(rb).filter((f) => f.startsWith('conditera-') && f.endsWith('.sql.gz')).sort();
    if (dumps.length) return resolve(rb, dumps[dumps.length - 1]);
  }
  const repo = resolve(PROJECT_ROOT, 'backups', 'conditera-latest.sql.gz');
  return existsSync(repo) ? repo : null;
}
const src = pickSource();
if (!src) { console.error('[anon] исходный дамп не найден'); process.exit(1); }
console.log(`[anon] источник: ${src} (${(statSync(src).size / 1024).toFixed(0)} КБ)`);

// ---------- 2. изолированная БД ----------
try { qAdmin(`DROP DATABASE IF EXISTS ${ANON_DB} WITH (FORCE)`); } catch { /* нет соединений */ }
qAdmin(`CREATE DATABASE ${ANON_DB}`);
console.log(`[anon] изолированная БД ${ANON_DB} создана`);

// восстановление дампа (plain SQL) в изолированную БД
execFileSync('bash', ['-c', 'exec gunzip -c "$1" | exec "$2" -h "$3" -p "$4" -U "$5" -d "$6" -v ON_ERROR_STOP=1 -q',
  'restore', src, resolve(cfg.pgBin, 'psql'), cfg.host, String(cfg.port), cfg.user, ANON_DB],
  { stdio: ['pipe', 'pipe', 'inherit'] });
console.log('[anon] дамп восстановлен в изолированную БД');

// ---------- 3. обезличивание ----------
const hash = bcrypt.hashSync('Demo1234!', 10); // тот же seed-пароль: вход в preview сохраняется
const demoList = DEMO_IDS.map((id) => `'${id}'`).join(',');

const steps = [
  // Криптографические материалы сессий — в preview-семени не нужны
  `TRUNCATE auth.refresh_tokens, auth.sessions`,
  // Журналы/очереди (payload может нести user_id, email, телефоны)
  `TRUNCATE public.outbox_events, public.audit_log, public.notification_deliveries, public.domain_events, public.rate_limit_buckets`,
  // Не-демо пользователи: email → user-<id>@example.com, пароль → Demo1234!
  `UPDATE auth.users SET email = 'user-' || replace(id::text, '-', '') || '@example.com',
      encrypted_password = '${hash}'
    WHERE id::text NOT IN (${demoList})`,
  // Не-демо профили: имя → generic, телефон/био/дата рождения/адрес → NULL (city остаётся — не идентифицирует)
  `UPDATE public.profiles SET display_name = 'Тестовый профиль ' || left(id::text, 8),
      phone = NULL, bio = NULL, birth_date = NULL, default_address = NULL
    WHERE id::text NOT IN (${demoList})`,
  // Заказы: контактные данные → фиктивные
  `UPDATE public.orders SET contact_name = 'Тестовый контакт', contact_phone = '+7-000-000-00-00',
      delivery_address = NULL, comment = NULL`,
  // Организации (создаются e2e, владельцы не-демо): реквизиты → NULL, имена → generic
  `UPDATE public.organizations SET legal_name = 'Тестовая организация ' || left(id::text, 8),
      display_name = 'Тест-организация ' || left(id::text, 8), inn = NULL, ogrn = NULL
    WHERE owner_user_id::text NOT IN (${demoList})`,
];
for (const s of steps) q(s);
console.log(`[anon] обезличивание применено (${steps.length} шагов)`);

// ---------- 4. валидация внутри изолированной БД ----------
// Числовый ответ одной колонки: -tA (tuples-only, unaligned) → чистое число
const count = (sql) => Number(psql(['-tA', '-c', sql], { db: ANON_DB }).trim());
const checks = {
  refresh_tokens: `SELECT count(*) FROM auth.refresh_tokens`,
  sessions: `SELECT count(*) FROM auth.sessions`,
  outbox: `SELECT count(*) FROM public.outbox_events`,
  audit: `SELECT count(*) FROM public.audit_log`,
  deliveries: `SELECT count(*) FROM public.notification_deliveries`,
  real_format_phones: `SELECT (SELECT count(*) FROM public.profiles WHERE phone IS NOT NULL AND phone NOT IN ('+7-000-000-00-00'))
     + (SELECT count(*) FROM public.orders WHERE contact_phone NOT IN ('+7-000-000-00-00'))`,
  foreign_domain_emails: `SELECT count(*) FROM auth.users
     WHERE email !~* '@(conditera\\.ru|example\\.com)$'`,
  demo_users: `SELECT count(*) FROM auth.users WHERE id::text IN (${demoList})`,
  users_total: `SELECT count(*) FROM auth.users`,
  // Телефоны в свободных текстах (не только phone-колонки): допустимы только
  // маска '+7-000-000-00-00' и сид-фикстура '+7-900-111-22-33' (scripts/seed.mjs)
  text_phones: `SELECT count(*) FROM (
      SELECT 1 FROM public.orders
        WHERE (coalesce(payment_instructions::text, '') || coalesce(comment, '')) ~ '\\+7[0-9[:space:]()-]{9,}'
          AND coalesce(payment_instructions::text, '') NOT LIKE '%900-111-22-33%'
      UNION ALL SELECT 1 FROM public.reviews WHERE text ~ '\\+7[0-9[:space:]()-]{9,}'
      UNION ALL SELECT 1 FROM public.wishes WHERE text ~ '\\+7[0-9[:space:]()-]{9,}'
      UNION ALL SELECT 1 FROM public.products WHERE coalesce(description, '') ~ '\\+7[0-9[:space:]()-]{9,}'
      UNION ALL SELECT 1 FROM public.profiles WHERE coalesce(bio, '') ~ '\\+7[0-9[:space:]()-]{9,}'
      UNION ALL SELECT 1 FROM public.reviews WHERE text ~ '\\+7[0-9[:space:]()-]{9,}'
    ) t`,
};
const results = {};
for (const [k, sql] of Object.entries(checks)) results[k] = count(sql);
const ok = results.refresh_tokens === 0 && results.sessions === 0 && results.real_format_phones === 0
  && results.foreign_domain_emails === 0 && results.demo_users === DEMO_IDS.length
  && results.text_phones === 0;
console.log('[anon] валидация:', JSON.stringify(results));
if (!ok) { console.error('[anon] ВАЛИДАЦИЯ НЕ ПРОЙДЕНА — preview-seed не создаётся'); process.exit(1); }

// ---------- 5. дамп обезличенной БД ----------
const dump = execFileSync(resolve(cfg.pgBin, 'pg_dump'),
  ['-h', cfg.host, '-p', String(cfg.port), '-U', cfg.user, '--clean', '--if-exists', ANON_DB],
  { maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' });
execFileSync('bash', ['-c', 'exec gzip -9 > "$1"', 'gzip', OUT], { input: dump, stdio: ['pipe', 'pipe', 'inherit'] });
console.log(`[anon] preview-seed: ${OUT} (${(statSync(OUT).size / 1024).toFixed(0)} КБ)`);

// ---------- 6. cleanup изолированной БД ----------
qAdmin(`DROP DATABASE IF EXISTS ${ANON_DB} WITH (FORCE)`);
console.log('[anon] изолированная БД удалена. Готово.');

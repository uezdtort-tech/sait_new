#!/usr/bin/env node
// Guard изоляции окружений Conditera (dev / staging / production).
// Проверяет файлы .env.docker (production) и .env.staging в текущем каталоге:
//   1. Все обязательные секреты непусты и достаточной длины;
//   2. Ни один секрет staging не совпадает с production (главный риск «случайного применения»);
//   3. Пароль superuser/контуров не равен известным dev-заглушкам.
// Код возврата 0 — окружения изолированы; 1 — есть пересечение/пустота (деплой запрещён).
// Запуск: node scripts/runtime/env-guard.mjs [путь-к-.env.docker] [путь-к-.env.staging]
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const REQUIRED = [
  'POSTGRES_PASSWORD',
  'JWT_SECRET',
  'CONDITERA_APP_DB_PASSWORD',
  'CONDITERA_MIGRATOR_DB_PASSWORD',
  'GOTRUE_DB_PASSWORD',
  'STORAGE_DB_PASSWORD',
  'AUTHENTICATOR_DB_PASSWORD',
];
// Значения, которые считаются dev-заглушками (не имеют права появляться в staging/production)
const DEV_PLACEHOLDERS = ['devsecret', 'changeme', 'password', '12345678', 'secret', 'demo1234'];

function parseEnv(path) {
  const env = {};
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

let failures = 0;
const fail = (m) => { console.error(`  ✗ ${m}`); failures += 1; };
const ok = (m) => console.log(`  ✓ ${m}`);

const prodPath = resolve(process.argv[2] || '.env.docker');
const stagPath = resolve(process.argv[3] || '.env.staging');

for (const [label, path] of [['production', prodPath], ['staging', stagPath]]) {
  console.log(`\n[${label}] ${path}`);
  if (!existsSync(path)) { fail('файл не существует — контур не настроен (это допустимо, если контур ещё не разворачивается)'); continue; }
  const env = parseEnv(path);
  for (const key of REQUIRED) {
    const v = env[key] || '';
    if (!v) fail(`${key} пуст`);
    else if (v.length < 24) fail(`${key} слишком короткий (<24 символов)`);
    else if (DEV_PLACEHOLDERS.some((p) => v.toLowerCase().includes(p))) fail(`${key} содержит dev-заглушку`);
  }
  if (failures === 0 || REQUIRED.every((k) => (env[k] || '').length >= 24)) ok('обязательные секреты непусты и криптостойки');
}

if (existsSync(prodPath) && existsSync(stagPath)) {
  console.log('\n[изоляция] пересечение секретов staging ↔ production:');
  const prod = parseEnv(prodPath);
  const stag = parseEnv(stagPath);
  let collisions = 0;
  for (const key of REQUIRED) {
    if (prod[key] && stag[key] && prod[key] === stag[key]) {
      fail(`${key}: ОДИНАКОВЫЙ секрет в staging и production — случайное применение миграций/секретов возможно`);
      collisions += 1;
    }
  }
  if (collisions === 0) ok('все секреты контуров различны — изоляция подтверждена');
  if (prod.JWT_SECRET && stag.JWT_SECRET && prod.JWT_SECRET === stag.JWT_SECRET) {
    fail('JWT_SECRET совпадает: сессии/токены одного контура валидны в другом');
  }
} else {
  console.log('\n[изоляция] сравнение пропущено: один из файлов отсутствует (генерация: scripts/gen-docker-env.sh / scripts/gen-staging-env.sh)');
}

console.log(failures === 0 ? '\n[env-guard] ОК: окружения изолированы' : `\n[env-guard] ПАДЕНИЙ: ${failures} — деплой запрещён до устранения`);
process.exit(failures === 0 ? 0 : 1);

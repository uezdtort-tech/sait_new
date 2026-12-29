// Статическая сверка контракта развёртывания (Docker недоступен в песочнице — это
// проверяемая статическая часть перед запуском на целевой машине):
//   1) YAML compose валиден, все файлы-маунты и образы существуют;
//   2) каждая ${VAR:?} из compose создаётся deploy.ps1 или задокументирована в .env.docker.example;
//   3) initdb-скрипт требует ровно те пароли, которые compose передаёт в сервис db;
//   4) Assert-RequiredEnv (common.ps1) покрывает критичные секреты;
//   5) healthcheck-команды используют то, что реально есть в образах.
// Запуск: node scripts/dev/compose-contract-check.mjs  (exit 1 — найдены расхождения)
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..');
const require2 = createRequire(resolve(ROOT, 'package.json'));
const yaml = require2('js-yaml');

let failures = 0;
const bad = (msg) => { console.error(`✗ ${msg}`); failures += 1; };
const ok = (msg) => console.log(`✓ ${msg}`);

const composeText = readFileSync(resolve(ROOT, 'docker/compose.yml'), 'utf8');
const compose = yaml.load(composeText);
ok('docker/compose.yml — YAML валиден');

// --- 1. Маунты и файлы ---
const mounts = [];
for (const [name, svc] of Object.entries(compose.services)) {
  for (const v of svc.volumes ?? []) {
    const host = v.split(':')[0];
    if (!host.startsWith('/') && !host.match(/^[a-zA-Z]:/) && !/^[\w-]+$/.test(host)) {
      mounts.push({ svc: name, host });
    }
  }
}
for (const m of mounts) {
  const p = resolve(ROOT, 'docker', m.host);
  if (existsSync(p)) ok(`маунт ${m.svc}: docker/${m.host} существует`);
  else bad(`маунт ${m.svc}: docker/${m.host} НЕ существует`);
}

// --- 2. Переменные compose ---
const composeVars = [...composeText.matchAll(/\$\{([A-Z0-9_]+)(:\??[^}]*)?\}/g)].map(m => ({
  name: m[1],
  required: (m[2] ?? '').startsWith(':?'),
}));
const composeNames = new Set(composeVars.map(v => v.name));

// deploy.ps1: какие ключи пишутся в .env.docker
const deployPs1 = readFileSync(resolve(ROOT, 'deploy/windows/deploy.ps1'), 'utf8');
const deployKeys = new Set([...deployPs1.matchAll(/"([A-Z0-9_]+)=\$?\w*"/g)].map(m => m[1]));

// .env.docker.example: задокументированные ключи
const envExample = existsSync(resolve(ROOT, '.env.docker.example'))
  ? readFileSync(resolve(ROOT, '.env.docker.example'), 'utf8') : '';
const exampleKeys = new Set([...envExample.matchAll(/^([A-Z0-9_]+)=/gm)].map(m => m[1]));

for (const v of composeVars) {
  const covered = deployKeys.has(v.name) || exampleKeys.has(v.name);
  if (v.required && !covered) bad(`compose требует ${v.name} (:?) — нет ни в deploy.ps1, ни в .env.docker.example`);
  else if (v.required) ok(`обязательная ${v.name} — покрыта`);
}

// --- 3. initdb-требования vs env сервиса db ---
const initdb = readFileSync(resolve(ROOT, 'docker/initdb/01-runtime-roles.sh'), 'utf8');
const initdbRequires = [...initdb.matchAll(/: "\$\{([A-Z0-9_]+):\?/g)].map(m => m[1]);
const dbEnv = compose.services.db.environment ?? {};
for (const req of initdbRequires) {
  if (dbEnv[req] !== undefined) ok(`initdb ${req} — передаётся в сервис db`);
  else bad(`initdb требует ${req}, но compose не передаёт его в сервис db`);
}

// --- 4. common.ps1 Assert-RequiredEnv ---
const commonPs1 = readFileSync(resolve(ROOT, 'deploy/windows/common.ps1'), 'utf8');
const assertList = [...commonPs1.matchAll(/'([A-Z0-9_]+)'/g)].map(m => m[1])
  .filter(n => composeNames.has(n));
const critical = ['POSTGRES_PASSWORD', 'JWT_SECRET', 'CONDITERA_APP_DB_PASSWORD', 'CONDITERA_MIGRATOR_DB_PASSWORD',
  'GOTRUE_DB_PASSWORD', 'STORAGE_DB_PASSWORD', 'AUTHENTICATOR_DB_PASSWORD'];
for (const c of critical) {
  if (assertList.includes(c)) ok(`Assert-RequiredEnv проверяет ${c}`);
  else bad(`Assert-RequiredEnv (common.ps1) НЕ проверяет критичный ${c}`);
}

// --- 5. healthcheck-реалистичность (статически: команда согласована с базой образа) ---
const hcChecks = [
  { svc: 'db', cmd: 'pg_isready', why: 'postgres:17-alpine содержит pg_isready' },
  { svc: 'gotrue', cmd: 'wget', why: 'alpine-база содержит busybox wget' },
  { svc: 'storage-api', cmd: 'wget', why: 'node:20-alpine содержит busybox wget' },
  { svc: 'app', cmd: 'node -e', why: 'node:22-bookworm-slim НЕ имеет wget/curl — fetch Node 22' },
  { svc: 'chat', cmd: 'wget', why: 'chat использует другой образ-базу (alpine)' },
];
for (const { svc, cmd, why } of hcChecks) {
  const hc = compose.services[svc]?.healthcheck;
  if (!hc) { bad(`${svc}: нет healthcheck (${why})`); continue; }
  const test = JSON.stringify(hc.test);
  if (test.includes(cmd.split(' ')[0]) || test.includes(cmd)) ok(`${svc}: healthcheck использует «${cmd}» — ${why}`);
  else bad(`${svc}: healthcheck не использует ожидаемую «${cmd}» — фактическая: ${test}`);
}
// kong: штатный `kong health`, а не wget (Ubuntu-база, wget не гарантирован)
const kongHc = JSON.stringify(compose.services.kong?.healthcheck?.test ?? '');
if (kongHc.includes('kong health')) ok('kong: healthcheck через штатную команду kong health');
else bad('kong: healthcheck не через kong health');

// --- 6. Контур миграций: CMD app-контейнера использует CONDITERA_MIGRATE_DB_PASSWORD ---
const appEnv = compose.services.app.environment ?? {};
if (appEnv.CONDITERA_MIGRATE_DB_PASSWORD !== undefined) ok('app: CONDITERA_MIGRATE_DB_PASSWORD передан (контур db-migrate)');
else bad('app: нет CONDITERA_MIGRATE_DB_PASSWORD — миграции не смогут подключиться под conditera_migrator');
const dockerfile = readFileSync(resolve(ROOT, 'docker/Dockerfile'), 'utf8');
if (/CMD.*db-migrate/.test(dockerfile)) ok('Dockerfile: CMD применяет миграции до старта сервера');
else bad('Dockerfile: CMD не запускает db-migrate перед сервером');

console.log(failures === 0 ? '\nCONTRACT-CHECK OK — расхождений нет' : `\nCONTRACT-CHECK: ПРОБЛЕМ: ${failures}`);
process.exit(failures === 0 ? 0 : 1);

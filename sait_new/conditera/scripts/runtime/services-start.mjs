#!/usr/bin/env node
// Запуск всех сервисов Conditera: БД → app (Next.js :3000) → chat (:3030) → outbox-worker. Идемпотентно.
// ПРЕДНАЗНАЧЕНИЕ: локальная dev-песочница. В docker-среде сервисы запускает docker-compose
// (restart: unless-stopped) — запуск этого скрипта рядом с compose создаст паразитные экземпляры.
// Флаг --watch: скрипт не завершается и перезапускает chat/worker при аварийном выходе.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, unlinkSync, openSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Корень проекта — от расположения скрипта (переносимость между средами)
const ROOT = resolve(import.meta.dirname, '..', '..');
const LOG = resolve(ROOT, 'runtime/logs');
mkdirSync(LOG, { recursive: true });

function portUp(url) {
  try {
    const out = execFileSync('curl', ['-s', '-o', '/dev/null', '-m', '2', '-w', '%{http_code}', url], { encoding: 'utf8' });
    return out.length > 0 && out !== '000';
  } catch {
    return false;
  }
}

// stdout/stderr фоновых сервисов — в runtime/logs/<сервис>.log: падения видны без strace
function openLog(name) {
  try {
    return openSync(resolve(LOG, name), 'a');
  } catch {
    return 'ignore';
  }
}

// ---- Watch-режим (--watch): локальный supervisor для chat/worker ----
// Перезапуск при аварийном выходе (эксп. backoff до 15 с); штатный graceful (SIGTERM,
// code 0 после проработки) тоже перезапускается — кроме мгновенного чистого выхода,
// который означает «экземпляр уже запущен» (EADDRINUSE в chat). В docker-среде роль
// supervisor-а выполняет restart: unless-stopped; watch — только для песочницы.
const WATCH = process.argv.includes('--watch');
let stopping = false;
const restartAttempt = new Map();
const children = new Map();
function supervise(name, cmd, args, onSpawn, delayMs = 0) {
  if (stopping) return;
  setTimeout(() => {
    if (stopping) return;
    const startedAt = Date.now();
    const p = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', openLog(`${name}.log`), openLog(`${name}.log`)] });
    children.set(name, p);
    onSpawn?.(p.pid);
    console.log(`[watch] ${name} запущен (pid ${p.pid})`);
    p.on('exit', (code, signal) => {
      children.delete(name);
      if (stopping) return;
      const uptime = Date.now() - startedAt;
      const immediateClean = code === 0 && uptime < 3000;
      console.log(`[watch] ${name} вышел: code=${code} signal=${signal} (uptime ${Math.round(uptime / 1000)} с)`);
      if (immediateClean) return;
      const attempt = code !== 0 ? (restartAttempt.get(name) || 0) + 1 : 0;
      restartAttempt.set(name, attempt);
      // Circuit-breaker: 5 подряд аварийных выходов = неисправная конфигурация/окружение.
      // Бесконечный цикл перезапуска не устраиваем — причина остаётся в runtime/logs/<name>.log.
      if (attempt >= 5) {
        console.error(`[watch] ${name}: ${attempt} аварийных выходов подряд — перезапуск остановлен, устраните причину (runtime/logs/${name}.log)`);
        return;
      }
      const delay = Math.min(1000 * 2 ** attempt, 15000);
      console.log(`[watch] перезапуск ${name} через ${delay} мс`);
      supervise(name, cmd, args, onSpawn, delay);
    });
  }, delayMs);
}
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[watch] ${sig}: остановка supervisor-а, graceful детей`);
    stopping = true;
    for (const [, p] of children) { try { p.kill('SIGTERM'); } catch { /* уже мёртв */ } }
    setTimeout(() => process.exit(0), 1000);
  });
}

// 1. БД: полный bootstrap-контур (initdb → роли → БД → расширения → restore дампа при fresh-кластере).
// Idempotentен: на работающей среде выполняется за секунды без изменений данных.
execFileSync('node', [`${ROOT}/scripts/runtime/db-bootstrap.mjs`], { stdio: 'inherit' });
// Свежий дамп при каждом старте: данные, накопленные с прошлого запуска, фиксируются
// до старта сервисов (git-копия backups/conditera-latest.sql.gz переживает пересоздание среды).
try {
  execFileSync('node', [`${ROOT}/scripts/runtime/db-backup.mjs`], { stdio: 'inherit' });
} catch (e) {
  console.error('[run] backup пропущен:', e.message);
}

// 2. Next.js (prod, порт 3000)
// Секреты для standalone-режима: `next start` с output:standalone не грузит .env.local
// сам — экспортируем ключевые переменные в окружение (как это делает start.sh в проде).
const envLocalPath = resolve(ROOT, '.env.local');
if (existsSync(envLocalPath)) {
  for (const line of readFileSync(envLocalPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
if (portUp('http://127.0.0.1:3000/api/health')) {
  console.log('[run] Next.js уже запущен');
} else if (WATCH) {
  // app тоже под супервизором: аварийное завершение next-server не оставляет preview мёртвым
  console.log('[run] watch: Next.js под supervisor-ом');
  supervise('app', 'npx', ['next', 'start', '-p', '3000', '-H', '127.0.0.1']);
} else {
  console.log('[run] запуск Next.js на :3000');
  const app = spawn('npx', ['next', 'start', '-p', '3000', '-H', '127.0.0.1'], { cwd: ROOT, detached: true, stdio: ['ignore', openLog('app.log'), openLog('app.log')] });
  app.unref();
}

// 3. chat-сервис (порт 3030, слушает 127.0.0.1)
if (portUp('http://127.0.0.1:3030/health')) {
  console.log('[run] chat уже запущен');
} else if (WATCH) {
  console.log('[run] watch: chat-сервис под supervisor-ом');
  supervise('chat', 'node', [`${ROOT}/services/chat/index.mjs`]);
} else {
  console.log('[run] запуск chat-сервиса на :3030');
  const chat = spawn('node', [`${ROOT}/services/chat/index.mjs`], { cwd: ROOT, detached: true, stdio: ['ignore', openLog('chat.log'), openLog('chat.log')] });
  chat.unref();
}

// 4. outbox-worker — единственный экземпляр по pid-файлу
const pidFile = resolve(LOG, 'worker.pid');
let workerRunning = false;
if (existsSync(pidFile)) {
  try {
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    // Целостность pid-файла: живой процесс обязан быть нашим worker (pid мог быть переиспользован)
    const cmd = existsSync(`/proc/${pid}/cmdline`) ? readFileSync(`/proc/${pid}/cmdline`, 'utf8') : '';
    if (!cmd.includes('worker/index.mjs')) throw new Error('процесс не является outbox-worker');
    process.kill(pid, 0);
    workerRunning = true;
    console.log('[run] worker уже запущен (pid ' + pid + ')');
  } catch {
    try { unlinkSync(pidFile); } catch { /* уже удалён */ }
    console.log('[run] stale pid-файл worker-а удалён');
  }
}
if (!workerRunning) {
  if (WATCH) {
    console.log('[run] watch: worker под supervisor-ом');
    supervise('worker', 'node', [`${ROOT}/services/worker/index.mjs`], (pid) => {
      writeFileSync(pidFile, String(pid));
    });
  } else {
    const worker = spawn('node', [`${ROOT}/services/worker/index.mjs`], { cwd: ROOT, detached: true, stdio: ['ignore', openLog('worker.log'), openLog('worker.log')] });
    worker.unref();
    writeFileSync(pidFile, String(worker.pid));
    console.log('[run] worker запущен (pid ' + worker.pid + ')');
  }
}

// В watch-режиме скрипт не завершается: он и есть supervisor. В обычном режиме
// после проверки готовности app скрипт заканчивается, сервисы остаются detached.
if (WATCH) {
  console.log('[watch] supervisor активен (app, chat, worker); выход: SIGTERM/SIGINT');
}

// ожидание готовности app
for (let i = 0; i < 40; i++) {
  if (portUp('http://127.0.0.1:3000/api/health')) break;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
}
console.log('[run] health:', portUp('http://127.0.0.1:3000/api/health') ? 'доступен' : 'НЕ ОТВЕЧАЕТ (см. runtime/logs)');

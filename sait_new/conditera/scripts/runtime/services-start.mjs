#!/usr/bin/env node
// Запуск всех сервисов Conditera: БД → app (Next.js :3000) → chat (:3030) → outbox-worker. Идемпотентно.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, appendFileSync, unlinkSync, openSync } from 'node:fs';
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

// 1. БД
execFileSync('node', [`${ROOT}/scripts/runtime/db-start.mjs`], { stdio: 'inherit' });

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
} else {
  console.log('[run] запуск Next.js на :3000');
  const app = spawn('npx', ['next', 'start', '-p', '3000', '-H', '127.0.0.1'], { cwd: ROOT, detached: true, stdio: 'ignore' });
  app.unref();
}

// 3. chat-сервис (порт 3030, слушает 127.0.0.1)
if (portUp('http://127.0.0.1:3030/health')) {
  console.log('[run] chat уже запущен');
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
    process.kill(pid, 0);
    workerRunning = true;
    console.log('[run] worker уже запущен (pid ' + pid + ')');
  } catch {
    try { unlinkSync(pidFile); } catch { /* уже удалён */ }
  }
}
if (!workerRunning) {
  const worker = spawn('node', [`${ROOT}/services/worker/index.mjs`], { cwd: ROOT, detached: true, stdio: ['ignore', openLog('worker.log'), openLog('worker.log')] });
  worker.unref();
  appendFileSync(pidFile, String(worker.pid));
  console.log('[run] worker запущен (pid ' + worker.pid + ')');
}

// ожидание готовности app
for (let i = 0; i < 40; i++) {
  if (portUp('http://127.0.0.1:3000/api/health')) break;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
}
console.log('[run] health:', portUp('http://127.0.0.1:3000/api/health') ? 'доступен' : 'НЕ ОТВЕЧАЕТ (см. runtime/logs)');

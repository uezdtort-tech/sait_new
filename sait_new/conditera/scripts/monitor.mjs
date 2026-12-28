#!/usr/bin/env node
// Мониторинг Conditera: периодический опрос /api/health (+ периодический полный прогон
// Health Center через health-run.mjs). Алертинг — честный: журнал алертов всегда;
// Telegram-уведомление ТОЛЬКО при настроенном TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_CHAT_IDS.
// Критерий отказа: status=fail (HTTP 503) или N подряд недоступных опросов.
// Usage: node scripts/monitor.mjs [--interval=30] [--heavy-every=3600] [--once]
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '..');
const BASE = process.env.MONITOR_BASE_URL || process.env.APP_URL || 'http://127.0.0.1:3000';
const intervalSec = Number((process.argv.find((a) => a.startsWith('--interval=')) || '').split('=')[1]) || 30;
const heavyEverySec = Number((process.argv.find((a) => a.startsWith('--heavy-every=')) || '').split('=')[1]) || 3600;
const once = process.argv.includes('--once');

const LOG_DIR = resolve(ROOT, 'runtime/logs');
mkdirSync(LOG_DIR, { recursive: true });
const ALERT_LOG = resolve(LOG_DIR, 'monitor-alerts.log');

function envOf(name) {
  if (process.env[name]) return process.env[name];
  const p = resolve(ROOT, '.env.local');
  try {
    const m = require('node:fs').readFileSync(p, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    return m ? m[1].trim() : undefined;
  } catch { return undefined; }
}

const TG_TOKEN = envOf('TELEGRAM_BOT_TOKEN');
const TG_CHATS = (envOf('TELEGRAM_ADMIN_CHAT_IDS') || '').split(',').map((s) => s.trim()).filter(Boolean);
const CHANNELS = ['log', ...(TG_TOKEN && TG_CHATS.length ? ['telegram'] : [])];

function ts() { return new Date().toISOString(); }

function alert(level, message) {
  const line = `${ts()} [${level}] ${message}`;
  try { appendFileSync(ALERT_LOG, line + '\n'); } catch {}
  console.error(line);
  if (TG_TOKEN && TG_CHATS.length) {
    for (const chat of TG_CHATS) {
      const r = spawnSync('curl', ['-sS', '-m', '10', '-X', 'POST',
        `https://api.telegram.org/bot${TG_TOKEN}/sendMessage`,
        '-H', 'Content-Type: application/json',
        '-d', JSON.stringify({ chat_id: chat, text: `Conditera [${level}] ${message}` })],
        { encoding: 'utf8', timeout: 15000 });
      if (r.status !== 0) console.error(`${ts()} [alert] telegram недоставлен (${chat}): ${r.stderr || 'network error'}`);
    }
  }
}

let downStreak = 0;
let alerting = false; // алерт открыт — не спамим на каждый опрос
let lastHeavy = 0;

async function probe() {
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(10000) });
    const ms = Date.now() - t0;
    const j = await r.json().catch(() => null);
    if (r.status === 503 || j?.status === 'fail') {
      downStreak += 1;
      const msg = `health=fail (${r.status}) db=${j?.database ?? '?'} err=${(j?.db_error ?? '').slice(0, 120)}`;
      if (!alerting) { alert('CRIT', msg); alerting = true; }
    } else {
      downStreak = 0;
      if (alerting) { alert('RECOVERY', `health восстановлен (${j?.status}, ${ms}мс)`); alerting = false; }
      console.log(`${ts()} health=${j?.status} db_latency=${j?.db_latency_ms}ms total=${j?.total_ms}ms`);
    }
  } catch (e) {
    downStreak += 1;
    if (!alerting && downStreak >= 3) { alert('CRIT', `приложение недоступно ${downStreak} опросов подряд: ${e.message}`); alerting = true; }
    console.error(`${ts()} probe error: ${e.message}`);
  }

  // Полный прогон Health Center раз в heavyEverySec (если приложению есть чем ответить)
  if (Date.now() - lastHeavy > heavyEverySec * 1000) {
    lastHeavy = Date.now();
    const r = spawnSync('node', [resolve(ROOT, 'scripts/health-run.mjs')], { encoding: 'utf8', timeout: 120_000 });
    if (r.status !== 0) alert('WARN', `Health Center: прогон с ошибками (${r.status}); stdout: ${String(r.stdout).slice(0, 200)}`);
    else console.log(`${ts()} health-center: OK\n${String(r.stdout).split('\n').slice(0, 4).join('\n')}`);
  }
}

console.log(`[monitor] ${BASE}, опрос каждые ${intervalSec}с, Health Center каждые ${heavyEverySec}с, каналы: ${CHANNELS.join(', ')}`);
if (TG_TOKEN && TG_CHATS.length) console.log('[monitor] telegram-алерты настроены');
else console.log('[monitor] telegram не настроен — алерты только в журнал runtime/logs/monitor-alerts.log (честное состояние)');

await probe();
if (!once) setInterval(probe, intervalSec * 1000);

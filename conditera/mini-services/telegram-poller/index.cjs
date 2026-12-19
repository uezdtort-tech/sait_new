// Long-polling воркер Telegram (ТЗ, Режим A): сам забирает апдейты у Telegram
// (getUpdates, long poll до 25с — пустой интервал не грузит CPU) и POST-ит их на
// ${APP_URL}/api/telegram/webhook с тем же секрет-заголовком. Offset двигается только
// после 2xx — при падении Next ничего не теряется; сетевые ошибки — backoff 1с→60с.
// Node-эквивалент bun-версии из ТЗ (тот же контракт: env, health на TG_POLLER_HEALTH_PORT).
const TELEGRAM_API = 'https://api.telegram.org';

function readDotEnvFiles() {
  // Как в cron-runner: значения из process.env, если пусто — парсим корневой .env.local/.env
  const fs = require('node:fs');
  const path = require('node:path');
  for (const name of ['.env.local', '.env']) {
    const file = path.join(__dirname, '..', '..', name);
    if (!fs.existsSync(file)) continue;
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!m) continue;
      const key = m[1];
      if (process.env[key]) continue;
      process.env[key] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

function readConfig() {
  readDotEnvFiles();
  const cfg = {
    token: process.env.TELEGRAM_BOT_TOKEN?.trim() || null,
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || null,
    appUrl: (process.env.APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, ''),
    healthPort: Number(process.env.TG_POLLER_HEALTH_PORT || 3032),
  };
  if (!cfg.token) {
    console.error('TELEGRAM_BOT_TOKEN не задан — poller не запущен (задай токен в .env.local)');
    process.exit(0);
  }
  if (!cfg.webhookSecret || cfg.webhookSecret.length < 16) {
    console.error('TELEGRAM_WEBHOOK_SECRET не задан или короче 16 символов — webhook-роут отклонит апдейты. Задай секрет.');
    process.exit(1);
  }
  return cfg;
}

const state = { lastUpdateId: 0, updatesProcessed: 0, postsFailed: 0, consecutiveErrors: 0, startedAt: new Date().toISOString() };

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function postToWebhook(cfg, update) {
  const res = await fetch(`${cfg.appUrl}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-telegram-bot-api-secret-token': cfg.webhookSecret },
    body: JSON.stringify(update),
  });
  if (res.status === 401) throw new Error('HTTP 401 — рассинхрон TELEGRAM_WEBHOOK_SECRET между poller и Next');
  if (res.status === 503) throw new Error('HTTP 503 — webhook-роут закрыт (секрет не настроен в Next)');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

async function pollOnce(cfg) {
  const url = `${TELEGRAM_API}/bot${cfg.token}/getUpdates?timeout=25&offset=${state.lastUpdateId + 1}&allowed_updates=["message"]`;
  const res = await fetch(url, { signal: AbortSignal.timeout(35_000) });
  if (!res.ok) throw new Error(`getUpdates HTTP ${res.status}`);
  const data = await res.json();
  if (!data.ok) throw new Error(`getUpdates не ok: ${data.description ?? ''}`);
  for (const update of data.result ?? []) {
    const text = update?.message?.text ?? '(не текст)';
    const chat = update?.message?.chat?.id;
    console.log(`update: #${update.update_id} message chat=${chat} "${String(text).slice(0, 60)}"`);
    try {
      await postToWebhook(cfg, update);
      state.lastUpdateId = update.update_id; // offset двигается только после 2xx
      state.updatesProcessed += 1;
      state.consecutiveErrors = 0;
    } catch (e) {
      state.postsFailed += 1;
      throw e; // уходим в backoff, offset не трогаем — апдейт придёт снова
    }
  }
}

function startHealthServer(cfg) {
  const http = require('node:http');
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'running',
      tokenSet: true,
      appUrl: cfg.appUrl,
      lastUpdateId: state.lastUpdateId,
      updatesProcessed: state.updatesProcessed,
      postsFailed: state.postsFailed,
      consecutiveErrors: state.consecutiveErrors,
      startedAt: state.startedAt,
      uptime_s: Math.round(process.uptime()),
    }));
  });
  server.listen(cfg.healthPort, '127.0.0.1');
}

(async () => {
  const cfg = readConfig();
  startHealthServer(cfg);
  console.log(`telegram-poller запущен: → ${cfg.appUrl}/api/telegram/webhook, health :${cfg.healthPort}`);
  let backoff = 1000;
  for (;;) {
    try {
      await pollOnce(cfg);
      backoff = 1000;
    } catch (e) {
      state.consecutiveErrors += 1;
      const wait = Math.min(backoff, 60_000);
      console.error(`webhook недоступен/ошибка: ${e.message} — повтор через ${Math.round(wait / 1000)}с`);
      await sleep(wait);
      backoff = Math.min(backoff * 2, 60_000);
    }
  }
})();

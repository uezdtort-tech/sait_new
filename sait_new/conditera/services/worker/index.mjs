// Outbox worker: доставляет события (уведомления) из outbox_events.
// Собственная подсистема уведомлений Conditera (мастер-промпт §19):
//   outbox → выбор шаблона/канала → in-app всегда; email только при настроенном SMTP; SMS при настроенном провайдере.
// Журнал каждой попытки — notification_deliveries с маскированным адресом и причиной отказа.
// Идемпотентность: idempotency_key на delivery; повтор события не дублирует отправку.
import { readFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { Pool } from 'pg';

const ROOT = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
function envOf(name) {
  if (process.env[name]) return process.env[name];
  const p = `${ROOT}/.env.local`;
  if (existsSync(p)) {
    const m = readFileSync(p, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    if (m) return m[1];
  }
  return undefined;
}
const LOG_DIR = `${ROOT}/runtime/logs`;
mkdirSync(LOG_DIR, { recursive: true });

const pool = new Pool({
  host: envOf('PGHOST') || '127.0.0.1',
  port: Number(envOf('PGPORT') || 5432),
  // Runtime-контур: conditera_app, не суперпользователь
  user: envOf('CONDITERA_DB_USER') || 'conditera_app',
  password: envOf('CONDITERA_DB_PASSWORD') || undefined,
  database: envOf('PGDATABASE') || 'conditera',
});

const SMTP_HOST = envOf('SMTP_HOST');
const SMTP_PORT = Number(envOf('SMTP_PORT') || 587);
const SMTP_USER = envOf('SMTP_USER');
const SMTP_PASS = envOf('SMTP_PASS');
const SMTP_FROM = envOf('SMTP_FROM') || 'Conditera <no-reply@conditera.ru>';
const SMS_KEY = envOf('SMS_PROVIDER_KEY');

let transporter = null;
if (SMTP_HOST && SMTP_USER && SMTP_PASS) {
  const nodemailer = await import('nodemailer');
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
  });
  console.log('[worker] SMTP-адаптер подключён:', SMTP_HOST);
} else {
  console.log('[worker] SMTP не настроен — email-канал в честном состоянии «не настроено»');
}
if (!SMS_KEY) console.log('[worker] SMS-провайдер не настроен — SMS-канал отключён');

function log(msg) {
  appendFileSync(`${LOG_DIR}/worker.log`, `${new Date().toISOString()} ${msg}\n`);
}

function maskDestination(dest) {
  if (!dest) return null;
  if (dest.includes('@')) {
    const [name, domain] = dest.split('@');
    return `${name.slice(0, 2)}***@${domain}`;
  }
  return `${dest.slice(0, 4)}***`;
}

// Шаблон → текст (переменные {{name}})
function render(template, vars) {
  let text = template.body;
  let subject = template.subject;
  for (const [k, v] of Object.entries(vars || {})) {
    text = text.replaceAll(`{{${k}}}`, String(v ?? ''));
    subject = subject.replaceAll(`{{${k}}}`, String(v ?? ''));
  }
  return { subject, text };
}

async function getEmail(user_id) {
  const r = await pool.query('select email from auth.users where id = $1', [user_id]);
  return r.rows[0]?.email ?? null;
}

async function processEvent(ev) {
  const payload = ev.payload || {};
  let deliveries = 0;
  // Событие для удалённого получателя доставить невозможно: помечаем 'dead' сразу,
  // а не ретраим до лимита (FK на in_app_notifications.user_id нарушается вечно)
  for (const uid of [payload.user_id, payload.conditer_id, payload.payee_id, payload.client_id]) {
    if (!uid) continue;
    const r = await pool.query('select 1 from auth.users where id = $1', [uid]);
    if (!r.rowCount) return { gone: `получатель ${uid.slice(0, 8)}… удалён` };
  }

  switch (ev.event_type) {
    case 'user.registered':
    case 'auth.password_reset': {
      deliveries += await notifyUser(payload.user_id, 'welcome', { name: payload.display_name || 'покупатель' }, 'service');
      break;
    }
    case 'order.created': {
      deliveries += await notifyUser(payload.conditer_id, 'order_created', { order_title: payload.order_title || 'заказ' }, 'transactional');
      break;
    }
    case 'payment.reported': {
      deliveries += await notifyUser(payload.payee_id, 'payment_reported', { amount: `${(payload.amount_minor / 100).toFixed(0)} ₽` }, 'transactional');
      break;
    }
    case 'payment.confirmed': {
      deliveries += await notifyUser(payload.client_id, 'payment_confirmed', { amount: `${(payload.amount_minor / 100).toFixed(0)} ₽` }, 'transactional');
      break;
    }
    case 'order.status_changed': {
      // обе стороны; статус в тексте уведомления — по-русски
      const STATUS_RU = {
        requested: 'новая заявка на услугу', negotiating: 'исполнитель предложил условия', confirmed: 'условия согласованы, заказ подтверждён',
        new: 'создан', awaiting_payment: 'ожидает оплаты', payment_reported: 'покупатель заявил о переводе',
        payment_confirmed: 'оплата подтверждена исполнителем', in_progress: 'в работе', ready: 'готов',
        delivering: 'передан в доставку', completed: 'завершён', cancelled: 'отменён', disputed: 'открыт спор', rejected: 'отклонён исполнителем',
      };
      const statusLabel = payload.status_ru || STATUS_RU[payload.to_status] || payload.to_status || '';
      if (payload.conditer_id) deliveries += await notifyUser(payload.conditer_id, 'order_status_changed', { order_title: payload.order_title || 'заказ', status: statusLabel }, 'transactional');
      if (payload.client_id) deliveries += await notifyUser(payload.client_id, 'order_status_changed', { order_title: payload.order_title || 'заказ', status: statusLabel }, 'transactional');
      break;
    }
    case 'recipe.purchased': {
      deliveries += await notifyUser(payload.author_id, 'order_status_changed', { order_title: `покупка рецепта: ${payload.recipe_title}`, status: 'оформлена' }, 'transactional');
      break;
    }
    default:
      log(`событие ${ev.event_type} без маршрута уведомления — отмечено доставленным (без отправок)`);
  }
  return deliveries;
}

async function notifyUser(userId, templateSlug, vars, category) {
  if (!userId) return 0;
  let count = 0;
  const tpl = await pool.query(
    `select * from public.notification_templates where slug = $1 and locale = 'ru' and is_active = true order by version desc limit 1`,
    [templateSlug]
  );
  const template = tpl.rows[0];
  const { subject, text } = template ? render(template, vars) : { subject: 'Conditera', text: `Событие: ${templateSlug}` };

  // 1. in-app — всегда (пользовательские предпочтения для service/marketing могут отключить)
  const pref = await pool.query(
    `select enabled from public.notification_preferences where user_id = $1 and category = $2 and channel = 'in_app'`,
    [userId, category]
  );
  const inAppAllowed = pref.rows[0]?.enabled !== false;
  if (inAppAllowed) {
    const idempotencyKey = `inapp:${templateSlug}:${userId}:${subject}`;
    const dup = await pool.query(`select 1 from public.notification_deliveries where idempotency_key = $1`, [idempotencyKey]);
    if (dup.rowCount === 0) {
      await pool.query(
        `insert into public.in_app_notifications(user_id, title, body) values ($1,$2,$3)`,
        [userId, subject, text]
      );
      await pool.query(
        `insert into public.notification_deliveries(event_type, template_slug, recipient_user_id, masked_destination, channel, status, idempotency_key, delivered_at)
         values ($1,$2,$3,$4,'in_app','delivered',$5, now())`,
        [templateSlug, templateSlug, userId, `user:${String(userId).slice(0, 8)}***`, idempotencyKey]
      );
      count++;
    }
  }

  // 2. email — только при настроенном SMTP (честный статус в журнале)
  const email = await getEmail(userId);
  if (email) {
    const prefEmail = await pool.query(
      `select enabled from public.notification_preferences where user_id = $1 and category = $2 and channel = 'email'`,
      [userId, category]
    );
    const emailAllowed = prefEmail.rows[0]?.enabled !== false;
    const idempotencyKey = `email:${templateSlug}:${userId}:${subject}`;
    const dup = await pool.query(`select 1 from public.notification_deliveries where idempotency_key = $1`, [idempotencyKey]);
    if (emailAllowed && dup.rowCount === 0) {
      if (transporter) {
        try {
          const info = await transporter.sendMail({ from: SMTP_FROM, to: email, subject: `${subject} — Conditera`, text });
          await pool.query(
            `insert into public.notification_deliveries(event_type, template_slug, recipient_user_id, masked_destination, channel, status, provider_message_id, idempotency_key, sent_at)
             values ($1,$2,$3,$4,'email','sent',$5,$6, now())`,
            [templateSlug, templateSlug, userId, maskDestination(email), info.messageId, idempotencyKey]
          );
          count++;
        } catch (e) {
          await pool.query(
            `insert into public.notification_deliveries(event_type, template_slug, recipient_user_id, masked_destination, channel, status, last_error, attempts, idempotency_key)
             values ($1,$2,$3,$4,'email','failed',$5,1,$6)`,
            [templateSlug, templateSlug, userId, maskDestination(email), e.message, idempotencyKey]
          );
          log(`email delivery failed for ${maskDestination(email)}: ${e.message}`);
        }
      } else {
        await pool.query(
          `insert into public.notification_deliveries(event_type, template_slug, recipient_user_id, masked_destination, channel, status, last_error, idempotency_key)
           values ($1,$2,$3,$4,'email','failed','SMTP не настроен: отправка недоступна (честное состояние)',$5)
           on conflict (idempotency_key) do nothing`,
          [templateSlug, templateSlug, userId, maskDestination(email), idempotencyKey]
        );
        log(`email skipped (SMTP not configured) for ${maskDestination(email)}`);
      }
    }
  }

  // 3. sms — только при настроенном провайдере (канал пока не настроен)
  if (!SMS_KEY) {
    log(`sms skipped (SMS provider not configured), template=${templateSlug}`);
  }
  return count;
}

async function tick() {
  // Разблокировка stale-событий: авария worker-а (kill) могла оставить события в
  // 'processing' — через 5 минут они считаются потерянными и возвращаются в работу
  await pool.query(
    `update public.outbox_events set status = 'pending'
     where status = 'processing' and next_attempt_at < now() - interval '5 minutes'`
  );
  const evs = await pool.query(
    `update public.outbox_events
     set status = 'processing', attempts = attempts + 1, next_attempt_at = now() + interval '60 seconds'
     where id in (
       select id from public.outbox_events
       where status = 'pending' and (next_attempt_at is null or next_attempt_at <= now())
       order by id limit 10
       for update skip locked
     ) returning *`
  );
  for (const ev of evs.rows) {
    try {
      const outcome = await processEvent(ev);
      if (outcome?.gone) {
        await pool.query(`update public.outbox_events set status = 'dead', last_error = $2 where id = $1`, [ev.id, outcome.gone]);
        log(`event ${ev.id} → dead: ${outcome.gone} (${ev.event_type})`);
        continue;
      }
      await pool.query(`update public.outbox_events set status = 'delivered', delivered_at = now() where id = $1`, [ev.id]);
      log(`delivered event ${ev.id} (${ev.event_type})`);
    } catch (e) {
      const status = ev.attempts >= 5 ? 'dead' : 'pending';
      await pool.query(`update public.outbox_events set status = $2, last_error = $3 where id = $1`, [ev.id, status, e.message]);
      log(`event ${ev.id} failed: ${e.message} (attempt ${ev.attempts}, status=${status})`);
    }
  }
}

console.log('[worker] outbox-worker запущен (интервал 5 с)');
await tick();
const interval = setInterval(tick, 5000);
process.on('SIGTERM', () => { clearInterval(interval); pool.end(); process.exit(0); });
process.on('SIGINT', () => { clearInterval(interval); pool.end(); process.exit(0); });
// Необработанная ошибка = потенциально неконсистентное состояние: лог → очистка best-effort
// (с таймаутом) → ненулевой exit → перезапуск supervisor-ом (compose restart / --watch).
function crash(kind, e) {
  console.error(`[worker] ${kind}:`, e?.stack || String(e));
  clearInterval(interval);
  const deadline = setTimeout(() => process.exit(1), 3000);
  pool.end().catch(() => {}).finally(() => { clearTimeout(deadline); process.exit(1); });
}
process.on('uncaughtException', (e) => crash('uncaughtException', e));
process.on('unhandledRejection', (e) => crash('unhandledRejection', e));

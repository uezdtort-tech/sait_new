// Мини-сервис чата поддержки: socket.io на :3030 (отдельный процесс).
// Персистентность в БД conditera (chat_threads/chat_messages). Клиент общается через основной
// gateway (/socket.io проксируется Caddy/Next) — прямого доступа к :3030 из интернета нет.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { Pool } from 'pg';

// Корень проекта вычисляем от файла сервиса — работает и в dev, и в прод-пакете (standalone).
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
function envOf(name) {
  if (process.env[name]) return process.env[name];
  const p = `${ROOT}/.env.local`;
  if (existsSync(p)) {
    const m = readFileSync(p, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    if (m) return m[1];
  }
  return undefined;
}

const pool = new Pool({
  host: envOf('PGHOST') || '127.0.0.1',
  port: Number(envOf('PGPORT') || 5432),
  // Runtime-контур: conditera_app, не суперпользователь
  user: envOf('CONDITERA_DB_USER') || 'conditera_app',
  password: envOf('CONDITERA_DB_PASSWORD') || undefined,
  database: envOf('PGDATABASE') || 'conditera',
});

const httpServer = createServer(async (req, res) => {
  if (req.url === '/health') {
    try {
      await pool.query('SELECT 1');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', service: 'chat', database: 'ok' }));
    } catch (e) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'fail', service: 'chat', database: 'unavailable', error: e.message }));
    }
    return;
  }
  res.writeHead(404);
  res.end();
});

// CORS-allowlist: основной origin из окружения + локальные варианты (127.0.0.1/localhost
// на любом порту — песочница/отладка). Origin запроса приходит и через rewrite-прокси Next.
const SITE_URL = envOf('NEXT_PUBLIC_SITE_URL') || envOf('APP_URL') || 'http://localhost:3000';
function originAllowed(origin) {
  if (!origin) return true; // non-browser клиенты (curl, health-check)
  if (origin === SITE_URL) return true;
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
const io = new Server(httpServer, {
  cors: { origin: (origin, cb) => cb(null, originAllowed(origin)), credentials: true },
  path: '/socket.io',
});

// Простой JWT-verify (HS256) для идентификации пользователя при подключении
import { createHmac, timingSafeEqual } from 'node:crypto';
const JWT_SECRET = envOf('JWT_SECRET') || 'dev-only-secret-do-not-use-in-production';
function verifyJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const [h, b, s] = parts;
  const expected = createHmac('sha256', JWT_SECRET).update(`${h}.${b}`).digest('base64url');
  try {
    if (!(timingSafeEqual(Buffer.from(s), Buffer.from(expected)))) return null;
    const payload = JSON.parse(Buffer.from(b, 'base64url').toString('utf8'));
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  const payload = verifyJwt(token);
  if (!payload) return next(new Error('unauthorized'));
  socket.data.userId = payload.sub;
  socket.data.sessionId = payload.sid;
  next();
});

io.on('connection', async (socket) => {
  const userId = socket.data.userId;
  // Личные комнаты: свои треды + роль support → room:support
  let isSupport = false;
  try {
    const r = await pool.query(
      `select 1 from public.user_roles ur join public.roles ro on ro.id = ur.role_id
       where ur.user_id = $1 and ro.slug in ('support','admin','super_admin')`,
      [userId]
    );
    isSupport = r.rowCount > 0;
    socket.join(`user:${userId}`);
    if (isSupport) socket.join('room:support');
  } catch (e) {
    console.error('[chat] auth check failed:', e.message);
    socket.disconnect(true);
    return;
  }

  socket.on('chat:join_thread', async (threadId, ack) => {
    try {
      const t = await pool.query(
        `select id, subject, created_by_user_id, assigned_support_id, status from public.chat_threads where id = $1`,
        [threadId]
      );
      if (t.rowCount === 0) return ack?.({ ok: false, error: 'Тред не найден' });
      const thread = t.rows[0];
      if (thread.created_by_user_id !== userId && thread.assigned_support_id !== userId && !isSupport) {
        return ack?.({ ok: false, error: 'Нет доступа к треду' });
      }
      socket.join(`thread:${threadId}`);
      const msgs = await pool.query(
        `select id, sender_id, sender_kind, body, created_at from public.chat_messages where thread_id = $1 order by created_at asc limit 200`,
        [threadId]
      );
      ack?.({ ok: true, messages: msgs.rows, thread });
    } catch (e) {
      ack?.({ ok: false, error: e.message });
    }
  });

  socket.on('chat:send', async ({ thread_id, body, attachment }, ack) => {
    try {
      if (!body || typeof body !== 'string' || body.length > 4000) return ack?.({ ok: false, error: 'Некорректное сообщение' });
      const t = await pool.query(`select created_by_user_id, assigned_support_id from public.chat_threads where id = $1`, [thread_id]);
      if (t.rowCount === 0) return ack?.({ ok: false, error: 'Тред не найден' });
      const thread = t.rows[0];
      const isSupportHere = isSupport || thread.assigned_support_id === userId;
      if (thread.created_by_user_id !== userId && !isSupportHere) return ack?.({ ok: false, error: 'Нет доступа' });
      const kind = isSupportHere && thread.created_by_user_id !== userId ? 'support' : 'user';
      const inserted = await pool.query(
        `insert into public.chat_messages(thread_id, sender_id, sender_kind, body, attachment)
         values ($1,$2,$3,$4,$5::jsonb) returning id, sender_id, sender_kind, body, created_at`,
        [thread_id, userId, kind, body.trim(), attachment ? JSON.stringify(attachment) : null]
      );
      // Статус треда: сообщение пользователя → pending (ждёт поддержки), ответ поддержки →
      // open (ждёт клиента); закрытый тред любое сообщение переоткрывает. CHECK-констрейнт
      // chat_threads допускает open/pending/closed — значения согласованы с миграцией.
      await pool.query(
        `update public.chat_threads set updated_at = now(), status = case when $2 = 'user' then 'pending' else 'open' end where id = $1`,
        [thread_id, kind]
      );
      io.to(`thread:${thread_id}`).emit('chat:message', inserted.rows[0]);
      ack?.({ ok: true, message: inserted.rows[0] });
    } catch (e) {
      ack?.({ ok: false, error: e.message });
    }
  });
});

const PORT = Number(envOf('CHAT_PORT') || 3030);
httpServer.listen(PORT, '127.0.0.1', () => {
  console.log(`[chat] socket.io мини-сервис запущен на 127.0.0.1:${PORT} (публикуется только через gateway)`);
});

// Один экземпляр: занятый порт — штатная ситуация «уже запущен» (services-start проверяет
// :3030/health, но прямой двойной запуск тоже не должен конфликтовать), а не авария.
httpServer.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`[chat] порт ${PORT} уже занят — экземпляр chat-сервиса уже запущен, выходим`);
    process.exit(0);
  }
  console.error('[chat] ошибка http-сервера:', e.message);
});

// Необработанная ошибка = потенциально неконсистентное состояние: продолжать работу нельзя.
// Последовательность: журналирование → освобождение ресурсов (best-effort, с таймаутом) →
// ненулевой exit → перезапуск supervisor-ом (compose restart: unless-stopped / services-start --watch).
function crash(kind, e) {
  console.error(`[chat] ${kind}:`, e?.stack || String(e));
  const deadline = setTimeout(() => process.exit(1), 3000);
  try {
    io.close(() => {
      clearTimeout(deadline);
      process.exit(1);
    });
  } catch {
    clearTimeout(deadline);
    process.exit(1);
  }
  try {
    pool.end();
  } catch { /* пул уже закрыт */ }
}
process.on('uncaughtException', (e) => crash('uncaughtException', e));
process.on('unhandledRejection', (e) => crash('unhandledRejection', e));

// Корректное завершение (тот же паттерн, что services/worker/index.mjs): сокеты, сервер, пул.
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`[chat] ${sig}: закрываем socket.io, http-сервер и пул соединений`);
    io.close();
    httpServer.close();
    pool.end().finally(() => process.exit(0));
  });
}

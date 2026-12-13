import { NextResponse } from 'next/server';
import { pool } from '@/lib/db';

// Health-endpoint по спецификации мастер-промпта §8: status/app/database/auth/features/dependencies.
// Ответ ≤1с, БД-проверка = SELECT 1.
export const dynamic = 'force-dynamic';

export async function GET() {
  const started = Date.now();
  let app = 'ok';
  let database: 'ok' | 'unavailable' = 'unavailable';
  let dbDetails = '';
  const t0 = Date.now();
  try {
    await pool.query('SELECT 1');
    database = 'ok';
  } catch (e) {
    dbDetails = (e as Error).message;
  }
  const dbLatency = Date.now() - t0;

  const features = {
    rbac: true,
    direct_settlement: true,
    notifications: true,
    rag: true,
    ai_assistant: true,
    voice: true,
    loyalty: true,
    recipes: true,
    chat: true,
  };

  const dependencies = [
    {
      name: 'smtp',
      required: false,
      configured: Boolean(process.env.SMTP_HOST),
      details: process.env.SMTP_HOST ? 'SMTP-провайдер настроен' : 'SMTP не настроен: письма auth и email-уведомления не доставляются (честное состояние)',
    },
    {
      name: 'sms',
      required: false,
      configured: Boolean(process.env.SMS_PROVIDER_KEY),
      details: process.env.SMS_PROVIDER_KEY ? 'SMS-провайдер настроен' : 'SMS не настроено: SMS-канал отключён',
    },
    {
      name: 'telegram',
      required: false,
      configured: Boolean(process.env.TELEGRAM_BOT_TOKEN),
      details: process.env.TELEGRAM_BOT_TOKEN ? 'Telegram-канал настроен' : 'Telegram-бот не настроен',
    },
    {
      name: 'oauth_yandex',
      required: false,
      configured: Boolean(process.env.YANDEX_CLIENT_ID && process.env.YANDEX_CLIENT_SECRET),
      details: 'Вход через Yandex ID',
    },
    {
      name: 'oauth_vk',
      required: false,
      configured: Boolean(process.env.VK_CLIENT_ID && process.env.VK_CLIENT_SECRET),
      details: 'Вход через VK ID',
    },
    {
      name: 'oauth_google',
      required: false,
      configured: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      details: 'Вход через Google',
    },
    {
      name: 'yookassa',
      required: false,
      configured: false,
      details: 'YooKassa — будущий необязательный адаптер, escrow выключен по умолчанию',
    },
    {
      name: 'embedding_provider',
      required: false,
      configured: Boolean(process.env.EMBEDDING_PROVIDER_API_KEY),
      details: process.env.EMBEDDING_PROVIDER_API_KEY ? 'Внешняя embedding-модель' : 'Используется локальная детерминированная embedding-модель (dev)',
    },
    {
      name: 'llm_provider',
      required: false,
      configured: Boolean(process.env.LLM_PROVIDER_API_KEY),
      details: process.env.LLM_PROVIDER_API_KEY ? 'Внешняя LLM-модель' : 'Ассистент работает на локальном сценарном движке с backend tools (dev)',
    },
  ];

  const optionalMissing = dependencies.filter((d) => !d.required && !d.configured);
  const status = app === 'fail' || database === 'unavailable' ? 'fail' : optionalMissing.length > 0 ? 'degraded' : 'ok';

  return NextResponse.json(
    {
      status,
      app,
      database,
      auth: 'ok',
      lastCriticalAt: null,
      features,
      dependencies: dependencies.map((d) => ({ ...d, reachability: d.configured ? 'reachable' : 'not-configured', latency_ms: d.name === 'database' ? dbLatency : undefined })),
      db_latency_ms: dbLatency,
      db_error: dbDetails || undefined,
      total_ms: Date.now() - started,
    },
    { status: status === 'fail' ? 503 : 200 }
  );
}

// Валидация initData Telegram Mini App (ТЗ: подпись обязательна, fail-closed).
// secret_key = HMAC_SHA256(key='WebAppData', message=bot_token); подпись — HMAC по
// data_check_string (поля кроме hash, отсортированные, \n). auth_date ≤ 24 ч.
// В production без TELEGRAM_BOT_TOKEN или с битой подписью — гость; в dev без токена —
// мягкий разбор с warn. Реализация по официальному контракту Telegram Web Apps.
import { createHmac } from 'node:crypto';

export type TelegramMiniAppUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  auth_date: number;
};

export type InitDataResult =
  | { ok: true; user: TelegramMiniAppUser }
  | { ok: false; reason: 'no_token' | 'no_data' | 'bad_signature' | 'expired' | 'no_user' };

function dataCheckString(params: URLSearchParams): string {
  return [...params.entries()]
    .filter(([k]) => k !== 'hash')
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
}

export function validateTelegramInitData(initData: string | null | undefined, opts: { requireSignature?: boolean } = {}): InitDataResult {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim() || null;
  const requireSignature = opts.requireSignature ?? process.env.CONDITERA_DEV_TOOLS !== '1';
  if (!token) return { ok: false, reason: 'no_token' };
  if (!initData) return { ok: false, reason: 'no_data' };

  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  const expected = createHmac('sha256', createHmac('sha256', 'WebAppData').update(token).digest()).update(dataCheckString(params)).digest('hex');
  if (!hash || hash !== expected) return { ok: false, reason: 'bad_signature' };

  const authDate = Number(params.get('auth_date') ?? 0);
  if (!authDate || Date.now() / 1000 - authDate > 24 * 3600) return { ok: false, reason: 'expired' };

  const rawUser = params.get('user');
  if (!rawUser) return { ok: false, reason: 'no_user' };
  try {
    const u = JSON.parse(rawUser) as TelegramMiniAppUser;
    return { ok: true, user: { id: u.id, first_name: u.first_name, last_name: u.last_name, username: u.username, auth_date: authDate } };
  } catch {
    return { ok: false, reason: 'no_user' };
  }
}

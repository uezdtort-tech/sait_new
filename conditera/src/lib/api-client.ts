// Клиентские вызовы API с CSRF double-submit.
export function getCsrfToken(): string {
  if (typeof document === 'undefined') return '';
  const m = document.cookie.match(/(?:^|;\s*)conditera-csrf=([^;]+)/);
  const value = m?.[1];
  return value ? decodeURIComponent(value) : '';
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string; details?: unknown } };

let csrfEnsured = false;

// Перед первым mutating-запросом сессии гарантируем наличие CSRF-cookie
export async function ensureCsrf(): Promise<void> {
  if (csrfEnsured || typeof document === 'undefined') return;
  if (getCsrfToken()) {
    csrfEnsured = true;
    return;
  }
  try {
    await fetch('/api/csrf', { credentials: 'same-origin' });
    csrfEnsured = true;
  } catch {
    // повторится при следующем запросе
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<ApiResult<T>> {
  const method = (init?.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) await ensureCsrf();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (init?.body && !(init.body instanceof FormData)) headers['content-type'] = 'application/json';
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers['x-csrf-token'] = getCsrfToken();
  const res = await fetch(path, { ...init, headers, credentials: 'same-origin' });
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, error: { code: 'BAD_RESPONSE', message: `Некорректный ответ сервера (${res.status})` } };
  }
  const typed = json as { ok?: boolean; data?: T; error?: { code: string; message: string; details?: unknown } };
  if (typed?.ok) return { ok: true, data: typed.data as T };
  return { ok: false, error: typed?.error ?? { code: 'UNKNOWN', message: 'Неизвестная ошибка' } };
}

export function apiGet<T>(path: string): Promise<ApiResult<T>> {
  return apiFetch<T>(path);
}

export function apiPost<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });
}

// Multipart-загрузка файла (FormData): content-type с boundary ставит браузер.
export function apiUpload<T>(path: string, form: FormData): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'POST', body: form });
}

export function apiPatch<T>(path: string, body: unknown): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'PATCH', body: JSON.stringify(body) });
}

export function apiDelete<T>(path: string): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { method: 'DELETE' });
}

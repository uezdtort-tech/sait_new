// Конфигурация адаптеров ИИ/агента. Секреты и локальные адреса наружу не отдаются:
// GET возвращает только фактические состояния и факт наличия ключа, но не его значение.
import { apiHandler, HTTP, ok } from '@/lib/http';
import { currentUser } from '@/lib/http';
import { can } from '@/lib/rbac';
import { query, queryOne } from '@/lib/db';
import { adapterFor } from '@/lib/health/adapters';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Раздел доступен только администраторам платформы');
    const rows = await query<Record<string, unknown>>(`select kind, name, enabled, mode, config, last_state, updated_at from health.adapter_config order by kind, name`);
    // Честная проверка доступности каждого адаптера
    const states: Record<string, unknown>[] = [];
    for (const row of rows) {
      const kind = String(row.kind);
      const a = adapterFor(kind as 'local_llm' | 'cloud_llm', String(row.name));
      const available = a ? await a.available() : false;
      states.push({ kind, name: row.name, available, note: a ? null : 'адаптер не настроен в окружении' });
      await query(`update health.adapter_config set last_state = $2::jsonb, updated_at = now() where kind = $3 and name = $4`,
        [null, JSON.stringify({ available, checked_at: new Date().toISOString() }), kind, row.name]).catch(() => null);
    }
    return ok({ adapters: rows, states, env: { local_llm_url_set: Boolean(process.env.HC_LLM_URL), cloud_provider: process.env.HC_CLOUD_PROVIDER ?? null, cloud_key_set: Boolean(process.env.HC_CLOUD_API_KEY) } });
  });
}

export function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Настройка адаптеров доступна только администраторам платформы');
    const body = (await req.json().catch(() => null)) as { kind?: 'local_llm' | 'cloud_llm' | 'agent'; name?: string; enabled?: boolean; mode?: 'advisory' | 'assist'; config?: Record<string, string> } | null;
    if (!body?.kind || !body?.name) return HTTP.badRequest('Требуются kind и name');
    // Секреты в config не принимаются: ключи задаются переменными окружения сервера
    const safeConfig = Object.fromEntries(Object.entries(body.config ?? {}).filter(([k]) => !/key|secret|token|password/i.test(k)));
    await query(
      `insert into health.adapter_config(kind, name, enabled, mode, config) values ($1,$2,$3,$4,$5::jsonb)
       on conflict (kind, name) do update set enabled = excluded.enabled, mode = excluded.mode, config = excluded.config, updated_at = now()`,
      [body.kind, body.name, body.enabled ?? false, body.mode ?? 'advisory', JSON.stringify(safeConfig)]
    );
    return ok({ saved: true, note: 'секреты задаются только переменными окружения сервера и не сохраняются' });
  });
}

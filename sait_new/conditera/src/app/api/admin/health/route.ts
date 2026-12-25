// API Центра качества: состояние и запуск проверок. Только администраторы (admin.panel).
// Запуск ручного прогона ограничен по частоте в runner (MIN_INTERVAL_MS) — защита от перегрузки.
import { apiHandler, HTTP, ok } from '@/lib/http';
import { currentUser } from '@/lib/http';
import { can } from '@/lib/rbac';
import { getState, runChecks } from '@/lib/health/runner';
import { ensureInbox } from '@/lib/health/adapters';

export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Раздел доступен только администраторам платформы');
    const state = await getState();
    return ok({ ...state, inbox_ready: ensureInbox() });
  });
}

export function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!can(user, 'admin.panel')) return HTTP.forbidden('Запуск проверок доступен только администраторам платформы');
    const body = (await req.json().catch(() => null)) as { action?: string; groups?: string[]; checkIds?: string[]; includeHeavy?: boolean; trigger?: 'manual' | 'ci' | 'schedule' } | null;
    if (body?.action !== 'run') return HTTP.badRequest('action: run');
    try {
      const result = await runChecks({ trigger: body.trigger ?? 'manual', groups: body.groups, checkIds: body.checkIds, includeHeavy: body.includeHeavy });
      return ok(result, { status: 201 });
    } catch (e) {
      if ((e as Error).message.includes('30 секунд')) {
        return HTTP.conflict('Проверки запускались менее 30 секунд назад — подождите немного', 'HC_RATE');
      }
      throw e;
    }
  });
}

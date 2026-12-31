// Смена статуса закупочного документа (ТЗ §3). Переходы валидируются дважды:
// серверной картой lib/procurement.ts и триггером в БД. Причина обязательна для отмены.
// Каждое изменение — событие purchase_order_events (автор, дата, откуда/куда, причина).
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure, clientIp } from '@/lib/http';
import { isAdminScoped, logAudit } from '@/lib/rbac';
import { PO_STATUS_LABELS, procurementAccess, transitionPurchaseOrder, type PoStatus } from '@/lib/procurement';

const VALID_STATUSES = new Set(Object.keys(PO_STATUS_LABELS));

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `po-status:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const to = typeof body.to === 'string' && VALID_STATUSES.has(body.to) ? (body.to as PoStatus) : '';
      if (!to) return HTTP.badRequest('Требуется корректный статус to');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : null;

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
        if (!access) return HTTP.forbidden('Закупочные документы доступны исполнителям');
        if (!access.canActProcurement) return HTTP.forbidden('Смена статуса недоступна вашей роли');
        // Согласование/отправка/подтверждение — руководство (owner/admin/manager)
        if (['approved', 'sent', 'confirmed', 'received'].includes(to) && !access.canApprove) {
          return HTTP.forbidden('Согласование и отправка документов доступна руководству организации');
        }

        try {
          const res = await transitionPurchaseOrder(c, { po_id: id, to, actor_id: user.id, reason });
          await logAudit(user.id, 'procurement.po_status', 'purchase_order', id, { from: res.from, to: res.to });
          return ok({
            message: res.from === res.to
              ? 'Документ уже в этом статусе (идемпотентный повтор)'
              : `Статус: ${PO_STATUS_LABELS[res.from]} → ${PO_STATUS_LABELS[res.to]}`,
            from: res.from, to: res.to,
          });
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg.startsWith('PO_BAD_TRANSITION:')) {
            return HTTP.conflict(`Недопустимый переход статуса: ${msg.replace('PO_BAD_TRANSITION:', '')}`, 'PO_BAD_TRANSITION');
          }
          if (msg === 'PO_NOT_FOUND') return HTTP.notFound('Закупочный документ не найден');
          if (msg === 'PO_CANCEL_REASON_REQUIRED') return HTTP.badRequest('Отмена документа требует причины');
          throw e;
        }
      });
    }
  );
}

void ApiFailure;

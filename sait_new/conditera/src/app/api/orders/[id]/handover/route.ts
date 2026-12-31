// Фиксация передачи готового изделия (ТЗ §11): кондитер регистрирует факт передачи
// (самовывоз/курьер/пункт выдачи), кому и когда. Фиктивные подтверждения получения
// или оплаты не создаются: платформа не удерживает деньги (прямой расчёт), а получение
// подтверждает покупатель в реальности, не в интерфейсе платформы.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';
import { loadOrder } from '@/lib/production-orders';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Передачу фиксирует сторона исполнителя');
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');
    const method = typeof body.method === 'string' ? body.method : '';
    if (!['pickup', 'courier', 'pickup_point'].includes(method)) return HTTP.badRequest("method: 'pickup' | 'courier' | 'pickup_point'");
    const receivedName = typeof body.received_name === 'string' && body.received_name.trim() ? body.received_name.trim().slice(0, 200) : null;
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null;
    const photos = Array.isArray(body.photos)
      ? body.photos.slice(0, 3).map((p) => {
          const rec = p as { url?: unknown; alt?: unknown };
          const url = typeof rec?.url === 'string' && rec.url.startsWith('/api/media/') ? rec.url.slice(0, 500) : '';
          const alt = typeof rec?.alt === 'string' ? rec.alt.slice(0, 120) : '';
          return url ? { url, alt } : null;
        }).filter((x): x is { url: string; alt: string } => x != null)
      : [];
    const idemKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim() ? body.idempotency_key.trim().slice(0, 200) : `handover:${id}`;

    // Передача фиксируется на статусах ready/delivering/completed (после готовности)
    const orderStatus = order.status;
    if (!['ready', 'delivering', 'completed'].includes(orderStatus)) {
      return HTTP.conflict('Передача фиксируется после готовности изделия', 'NOT_READY');
    }

    const res = await withTransaction(async (c) => {
      const existing = (await c.query<{ id: string }>(`select id from public.order_handovers where idempotency_key = $1`, [idemKey])).rows[0];
      if (existing) return { id: existing.id, idempotent: true };
      const ins = await c.query<{ id: string }>(
        `insert into public.order_handovers(order_id, handed_by, method, received_name, note, photos, idempotency_key)
         values ($1,$2,$3,$4,$5,$6::jsonb,$7) returning id`,
        [id, user.id, method, receivedName, note, JSON.stringify(photos), idemKey]
      );
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.handover','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ method, received_name: receivedName })]);
      return { id: ins.rows[0]!.id, idempotent: false };
    });
    await logAudit(user.id, 'order.handover', 'order', id, { method, idempotent: res.idempotent });
    return ok({
      handover_id: res.id,
      idempotent: res.idempotent,
      message: res.idempotent ? 'Передача уже зафиксирована ранее' : 'Передача изделия зафиксирована',
    }, { status: res.idempotent ? 200 : 201 });
  });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const isClient = order.client_id === user.id;
    if (!isClient && !(await conditerAccess(order, user.id))) return HTTP.forbidden('Нет доступа к заказу');
    const rows = await withTransaction(async (c) =>
      (await c.query(
        `select h.id, h.method, h.received_name, h.note, h.photos, h.created_at, p.display_name as handed_by_name
         from public.order_handovers h join public.profiles p on p.id = h.handed_by
         where h.order_id = $1 order by h.created_at desc`,
        [id]
      )).rows
    );
    return ok({ handovers: rows });
  });
}

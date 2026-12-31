// Замены ингредиентов (ТЗ §10): управляемый процесс с серверной проверкой аллергенов.
// Замена фиксируется в order_substitutions; дельту аллергенов считает СЕРВЕР по
// номенклатуре. Если замена добавляет аллергены — требуется решение покупателя
// (conditer не может одобрить сам), иначе применяется сразу. Исходная согласованная
// спецификация не изменяется; история замен видна обеим сторонам.
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne, query } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';
import { loadOrder } from '@/lib/production-orders';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const isClient = order.client_id === user.id;
    const access = isClient || await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Нет доступа к заказу');
    const rows = await query(
      `select s.id, s.stage_id, s.from_ingredient_id, fi.name as from_name, fi.allergens as from_allergens,
              s.to_ingredient_id, ti.name as to_name, ti.allergens as to_allergens,
              s.qty_base::float8 as qty_base, s.reason, s.allergen_delta, s.requires_client, s.status,
              s.proposed_by, pu.display_name as proposed_by_name, s.decided_by, du.display_name as decided_by_name,
              s.decided_at, s.created_at
       from public.order_substitutions s
       join public.ingredients fi on fi.id = s.from_ingredient_id
       join public.ingredients ti on ti.id = s.to_ingredient_id
       join public.profiles pu on pu.id = s.proposed_by
       left join public.profiles du on du.id = s.decided_by
       where s.order_id = $1 order by s.created_at desc limit 50`,
      [id]
    );
    return ok({ substitutions: rows });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const access = await conditerAccess(order, user.id);
    if (!access) return HTTP.forbidden('Замену предлагает сторона исполнителя');
    if (['completed', 'cancelled', 'rejected'].includes(order.status)) {
      return HTTP.conflict('Заказ закрыт — замены недоступны', 'ORDER_CLOSED');
    }
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');
    const fromId = typeof body.from_ingredient_id === 'string' ? body.from_ingredient_id : '';
    const toId = typeof body.to_ingredient_id === 'string' ? body.to_ingredient_id : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (!fromId || !toId) return HTTP.badRequest('Требуются from_ingredient_id и to_ingredient_id');
    if (fromId === toId) return HTTP.badRequest('Замена на тот же ингредиент не имеет смысла');
    if (!reason) return HTTP.badRequest('Укажите причину замены (история требований §10)');
    const stageId = typeof body.stage_id === 'string' && body.stage_id ? body.stage_id : null;
    const idemKey = typeof body.idempotency_key === 'string' && body.idempotency_key.trim()
      ? body.idempotency_key.trim().slice(0, 200) : `subst:${id}:${randomUUID()}`;

    const result = await withTransaction(async (c) => {
      const ings = (await c.query<{ id: string; name: string; allergens: string[]; substitution_group: string | null; base_unit: string }>(
        `select id, name, allergens, substitution_group, base_unit from public.ingredients where id in ($1, $2)`,
        [fromId, toId]
      )).rows;
      const from = ings.find((x) => x.id === fromId);
      const to = ings.find((x) => x.id === toId);
      if (!from || !to) throw new ApiFailure(404, 'SUBSTITUTION_NOT_FOUND', 'Ингредиент не найден');
      // Серверная проверка аллергенов (ТЗ §10): дельта = новые аллергены «to» относительно «from»
      const delta = (to.allergens ?? []).filter((a) => !(from.allergens ?? []).includes(a));
      // Единицы: замена между разными группами (г↔мл) без плотности запрещена
      if ((from.base_unit === 'г' && to.base_unit === 'мл') || (from.base_unit === 'мл' && to.base_unit === 'г')) {
        throw new ApiFailure(400, 'UNIT_MISMATCH', 'Замена массы на объём без подтверждённой плотности запрещена');
      }
      const requiresClient = delta.length > 0;
      const ins = await c.query<{ id: string; status: string }>(
        `insert into public.order_substitutions(order_id, stage_id, from_ingredient_id, to_ingredient_id, qty_base, reason,
           allergen_delta, requires_client, status, proposed_by, idempotency_key)
         values ($1,$2,$3,$4,$5,$6,$7::text[],$8,$9,$10,$11)
         on conflict (idempotency_key) do nothing
         returning id, status`,
        [id, stageId, fromId, toId, Number(body.qty_base) > 0 ? Math.round(Number(body.qty_base) * 1000) / 1000 : null,
         reason, delta, requiresClient, requiresClient ? 'proposed' : 'applied', user.id, idemKey]
      );
      if (!ins.rows[0]) {
        const ex = (await c.query<{ id: string; status: string }>(
          `select id, status from public.order_substitutions where idempotency_key = $1`, [idemKey])).rows[0];
        return { id: ex?.id ?? '', status: ex?.status ?? 'proposed', idempotent: true, requiresClient, delta };
      }
      const row = ins.rows[0];
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.substitution_proposed','order',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ from: from.name, to: to.name, delta, requires_client: requiresClient })]);
      if (!requiresClient) {
        // Без аллергенной дельты — применяется сразу, но фиксируется в истории и видно покупателю
        await c.query(
          `insert into public.production_stage_log(order_id, actor_id, action, payload)
           values ($1,$2,'substitution',$3::jsonb)`,
          [id, user.id, JSON.stringify({ from: from.name, to: to.name, reason, delta })]
        );
        await c.query(`insert into public.outbox_events(event_type, payload) values ('order.substitution_applied', $1::jsonb)`,
          [JSON.stringify({ order_id: id, from: from.name, to: to.name, allergen_delta: delta, client_id: order.client_id })]);
        await c.query(`update public.order_substitutions set decided_by = $2, decided_at = now() where id = $1`, [row.id, user.id]);
      }
      return { id: row.id, status: row.status, idempotent: false, requiresClient, delta };
    });
    await logAudit(user.id, 'order.substitution', 'order', id, { status: (result as { status: string }).status });
    return ok({
      substitution_id: (result as { id: string }).id,
      status: (result as { status: string }).status,
      idempotent: (result as { idempotent: boolean }).idempotent,
      allergen_delta: (result as { delta: string[] }).delta,
      requires_client_decision: (result as { requiresClient: boolean }).requiresClient,
      message: (result as { requiresClient: boolean }).requiresClient
        ? 'Замена добавляет аллергены — требуется согласие покупателя (исходная спецификация не меняется)'
        : 'Замена применена и зафиксирована в истории производства',
    }, { status: 201 });
  });
}

// Производственные этапы заказа (ТЗ §8, §9): отметка выполнения + фактическое исполнение.
// Простая отметка (rev, n, done) сохранена для совместимости с предыдущим этапом.
// Полное завершение (action='complete'): фактический расход ингредиентов → списание
// с склада (из резерва заказа writeoff_reserved, излишек — writeoff из свободного остатка),
// сопоставление план/факт (отклонения), комментарий, фото этапа. Всё — в одной транзакции;
// исходная согласованная спецификация не изменяется, история — production_stage_log.
import { randomUUID } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';
import { loadOrder, orderRequirementsWithStock } from '@/lib/production-orders';
import { ownerScopeForOrder } from '@/lib/warehouse';
import { writeoffWithBatches } from '@/lib/procurement';
import { computeDeviations } from '@/lib/cost';

type ActualInput = { ingredient_id?: string; qty?: string; qty_base?: number };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as {
      rev?: number; n?: number; done?: boolean; action?: 'start' | 'complete';
      actual?: ActualInput[]; comment?: string; photos?: { url?: string; alt?: string }[];
      idempotency_key?: string;
    } | null;
    const rev = Math.trunc(Number(body?.rev));
    const n = Math.trunc(Number(body?.n));
    if (!Number.isFinite(rev) || rev < 0) return HTTP.badRequest('Требуется номер редакции (rev)');
    if (!Number.isFinite(n) || n < 1) return HTTP.badRequest('Требуется номер этапа (n)');

    const order = await loadOrder(id);
    if (!order) return HTTP.notFound('Заказ не найден');
    const sellerAccess = await conditerAccess(order, user.id);
    if (!sellerAccess) return HTTP.forbidden('Отмечать этапы может только сторона исполнителя');
    if (['completed', 'cancelled', 'rejected'].includes(order.status)) {
      return HTTP.conflict('Заказ закрыт — отметки этапов недоступны', 'ORDER_CLOSED');
    }

    const scope = ownerScopeForOrder(order);

    if (body?.action === 'start') {
      const upd = await queryOne<{ id: string }>(
        `update public.order_production_stages
         set started_at = coalesce(started_at, now()), assignee_id = coalesce(assignee_id, $2)
         where order_id = $1 and rev = $3 and n = $4 and done_at is null returning id`,
        [id, user.id, rev, n]
      );
      if (!upd) return ok({ message: 'Этап уже начат или завершён', idempotent: true });
      await withTransaction(async (c) => {
        await c.query(
          `insert into public.production_stage_log(stage_id, order_id, actor_id, action, payload)
           values ($1,$2,$3,'start',$4::jsonb)`,
          [upd.id, id, user.id, JSON.stringify({ rev, n })]
        );
      });
      await logAudit(user.id, 'production.stage_start', 'order', id, { rev, n });
      return ok({ message: 'Этап начат', rev, n });
    }

    const done = body?.action === 'complete' ? true : body?.done !== false;
    const stage = await queryOne<{ id: string; title: string; done_at: string | null; actual: unknown; photos: unknown; comment: string | null }>(
      `select id, title, done_at, actual, photos, comment from public.order_production_stages
       where order_id = $1 and rev = $2 and n = $3`,
      [id, rev, n]
    );
    if (!stage) return HTTP.notFound('Этап не найден');

    // Простая отметка (совместимость) без фактического расхода
    if (!body?.action && (body?.actual == null && body?.comment == null && body?.photos == null)) {
      const upd = done
        ? await queryOne<{ id: string }>(
            `update public.order_production_stages set done_at = now(), done_by = $2 where id = $1 and done_at is null returning id`,
            [stage.id, user.id]
          )
        : await queryOne<{ id: string }>(
            `update public.order_production_stages set done_at = null, done_by = null where id = $1 and done_at is not null returning id`,
            [stage.id]
          );
      if (!upd) return ok({ message: done ? 'Этап уже отмечен выполненным' : 'Этап уже снят с выполнения', idempotent: true });
      await logAudit(user.id, done ? 'production.stage_done' : 'production.stage_undo', 'order', id,
        { rev, n, title: stage.title.slice(0, 120), order_number: order.order_number });
      return ok({ message: done ? 'Этап выполнен' : 'Отметка выполнения снята', rev, n, done });
    }

    // Полное завершение с фактическими данными
    const actualLines: { ingredient_id: string; qty_base: number; unit: string }[] = [];
    if (Array.isArray(body?.actual)) {
      for (const a of body!.actual!.slice(0, 100)) {
        const ingId = typeof a?.ingredient_id === 'string' ? a.ingredient_id : '';
        if (!ingId) return HTTP.badRequest('Фактический расход: требуется ingredient_id');
        let qtyBase: number;
        if (a.qty_base != null) {
          qtyBase = Number(a.qty_base);
        } else if (typeof a.qty === 'string') {
          const m = a.qty.trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(кг|г|гр|л|мл|шт)?\.?$/i);
          if (!m?.[1]) return HTTP.badRequest(`Фактический расход: некорректное количество «${a.qty}»`);
          qtyBase = parseFloat(m[1]) * (m[2] === 'кг' || m[2] === 'л' ? 1000 : 1);
          if (!Number.isFinite(qtyBase) || qtyBase <= 0) return HTTP.badRequest(`Фактический расход: некорректное количество «${a.qty}»`);
        } else {
          return HTTP.badRequest('Фактический расход: требуется qty или qty_base');
        }
        if (!Number.isFinite(qtyBase) || qtyBase <= 0) return HTTP.badRequest('Фактический расход: положительное число');
        // Единица позиции: из потребности (базовая единица номенклатуры)
        actualLines.push({ ingredient_id: ingId, qty_base: Math.round(qtyBase * 1000) / 1000, unit: '' });
      }
    }
    const photos = Array.isArray(body?.photos)
      ? body!.photos!.slice(0, 6).map((p) => {
          const url = typeof p?.url === 'string' ? p.url : '';
          const alt = typeof p?.alt === 'string' ? p.alt.slice(0, 120) : '';
          return url.startsWith('/api/media/') ? { url: url.slice(0, 500), alt } : null;
        }).filter((x): x is { url: string; alt: string } => x != null)
      : [];
    const comment = typeof body?.comment === 'string' ? body.comment.trim().slice(0, 1000) : null;
    const idemBase = body?.idempotency_key?.trim() || `stage:${stage.id}:${randomUUID()}`;

    const result = await withTransaction(async (c) => {
      // Фактический расход: списание со склада заказа.
      const consumptionLog: { ingredient_id: string; qty_base: number; unit: string; from_reservation: boolean; batch_id?: string | null }[] = [];
      if (actualLines.length > 0) {
        const reqs = await orderRequirementsWithStock(order);
        const planMap = new Map(reqs.lines.map((l) => [l.ingredient_id, l]));
        for (const line of actualLines) {
          const plan = planMap.get(line.ingredient_id);
          const unit = plan?.unit ?? 'г';
          line.unit = unit;
          if (!plan) throw new ApiFailure(400, 'UNKNOWN_INGREDIENT', 'Фактический расход: ингредиент не входит в потребность заказа — оформите замену или изменение состава');
          // 1) списываем из активного резерва заказа (в пределах остатка резерва)
          const reservation = (await c.query<{ id: string; qty_base: string; consumed_base: string }>(
            `select id, qty_base::text as qty_base, consumed_base::text as consumed_base
             from public.order_reservations
             where order_id = $1 and ingredient_id = $2 and status = 'active' for update`,
            [id, line.ingredient_id]
          )).rows[0];
          let remaining = line.qty_base;
          if (reservation) {
            const reservedLeft = Math.round((Number(reservation.qty_base) - Number(reservation.consumed_base)) * 1000) / 1000;
            const fromReserve = Math.min(reservedLeft, remaining);
            if (fromReserve > 0) {
              // Списание из резерва с привязкой к партиям (FEFO, §6 прослеживаемость);
              // партии без срока/остатков до внедрения — операция без batch_id (совместимость).
              const resvWriteoff = await writeoffWithBatches(c, {
                scope, ingredient_id: line.ingredient_id, op: 'writeoff_reserved', qty_base: fromReserve,
                order_id: id, reservation_id: reservation.id, stage_id: stage.id,
                reason: 'фактический расход этапа', actor_id: user.id,
                idem_prefix: `${idemBase}:${line.ingredient_id}:resv`,
              });
              for (const w of resvWriteoff.written) {
                consumptionLog.push({ ingredient_id: line.ingredient_id, qty_base: w.qty_base, unit, from_reservation: true, batch_id: w.batch_id });
              }
              const consumed = Math.round((Number(reservation.consumed_base) + fromReserve) * 1000) / 1000;
              const fully = consumed >= Number(reservation.qty_base);
              await c.query(
                `update public.order_reservations set consumed_base = $2, consumed_at = $3, status = $4
                 where id = $1`,
                [reservation.id, consumed, fully ? new Date().toISOString() : null, fully ? 'consumed' : 'active']
              );
              remaining = Math.round((remaining - fromReserve) * 1000) / 1000;
            }
          }
          // 2) излишек — из свободного остатка (триггер отклонит при нехватке)
          if (remaining > 0) {
            try {
              const stockWriteoff = await writeoffWithBatches(c, {
                scope, ingredient_id: line.ingredient_id, op: 'writeoff', qty_base: remaining,
                order_id: id, stage_id: stage.id, reason: 'фактический расход сверх резерва',
                actor_id: user.id, idem_prefix: `${idemBase}:${line.ingredient_id}:stock`,
              });
              for (const w of stockWriteoff.written) {
                consumptionLog.push({ ingredient_id: line.ingredient_id, qty_base: w.qty_base, unit, from_reservation: false, batch_id: w.batch_id });
              }
            } catch (e) {
              const msg = (e as { message?: string }).message ?? '';
              if (msg.includes('Недостаточно')) {
                // Откат всей транзакции: частичное списание недопустимо (§6 атомарность)
                throw new ApiFailure(409, 'STOCK_SHORTAGE', `Недостаточно свободного остатка для списания фактического расхода: ${plan.name}. Оформите поступление/закупку.`);
              }
              throw e;
            }
          }
        }
      }

      // Отклонения план/факт (по позициям с потребностью)
      let deviation: unknown = null;
      if (actualLines.length > 0) {
        const reqs = await orderRequirementsWithStock(order);
        const planned = new Map(reqs.lines.map((l) => [l.ingredient_id, { qty: l.required, unit: l.unit }]));
        const names = new Map(reqs.lines.map((l) => [l.ingredient_id, l.name]));
        const devs = computeDeviations(planned, actualLines).map((d) => ({ ...d, name: names.get(d.ingredient_id) ?? '' }));
        deviation = devs;
      }

      // Обновление этапа: done_at ставится один раз (повторное complete — ошибка состояния)
      const upd = await c.query<{ id: string }>(
        `update public.order_production_stages
         set done_at = case when $2 then now() else done_at end,
             done_by = case when $2 then $3 else done_by end,
             started_at = coalesce(started_at, now()),
             actual = case when $4::jsonb <> '[]'::jsonb then $4::jsonb else actual end,
             photos = case when $5::jsonb <> '[]'::jsonb then photos || $5::jsonb else photos end,
             comment = coalesce($6, comment)
         where id = $1 and (done_at is null or $2 = false)
         returning id`,
        [stage.id, done, user.id, JSON.stringify(actualLines.map((a) => ({ ingredient_id: a.ingredient_id, qty_base: a.qty_base, unit: a.unit }))), JSON.stringify(photos), comment]
      );
      if (!upd.rows[0]) {
        if (done && stage.done_at) throw new ApiFailure(409, 'STAGE_DONE', 'Этап уже выполнен — отметки задним числом не изменяются');
        return { deviation: null, consumptionLog, idempotent: true };
      }
      await c.query(
        `insert into public.production_stage_log(stage_id, order_id, actor_id, action, payload, deviation)
         values ($1,$2,$3,'complete',$4::jsonb,$5::jsonb)`,
        [stage.id, id, user.id,
         JSON.stringify({ actual: actualLines, consumption: consumptionLog, comment, photos: photos.length, reason: (body as { reason?: string })?.reason?.slice(0, 500) ?? null }),
         deviation == null ? null : JSON.stringify(deviation)]
      );
      return { deviation, consumptionLog, idempotent: false };
    });
    await logAudit(user.id, 'production.stage_complete', 'order', id,
      { rev, n, title: stage.title.slice(0, 120), actual_lines: actualLines.length, photos: photos.length });
    return ok({
      message: 'Этап выполнен, фактический расход зафиксирован',
      rev, n,
      deviation: (result as { deviation: unknown }).deviation,
      consumption: (result as { consumptionLog: unknown }).consumptionLog,
    });
  });
}

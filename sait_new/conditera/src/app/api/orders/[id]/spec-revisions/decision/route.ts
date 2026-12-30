// Решение по изменению спецификации: принимает ТОЛЬКО противоположная сторона
// (предложил покупатель — решает исполнитель, и наоборот).
// accept(price): сумма заказа пересчитывается сервером ТОЛЬКО до заявления об оплате;
//                позиция заказа kind='custom' обновляется в той же транзакции.
// accept(composition): технологическая карта изменения становится действующей —
//                невыполненные этапы заменяются этапами новой редакции (rev=N),
//                выполненные этапы сохраняются как история работы; исходный снимок
//                спецификации НЕ перезаписывается (полная история — в revisions).
import { queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { conditerAccess } from '@/lib/org-access';

const PRICE_STATUSES = ['new', 'confirmed', 'negotiating'];
const COMPOSITION_STATUSES = ['new', 'confirmed', 'in_progress'];

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = (await req.json().catch(() => null)) as { rev?: number; action?: 'accept' | 'decline' | 'cancel' } | null;
    const rev = Math.trunc(Number(body?.rev));
    if (!Number.isFinite(rev) || rev < 1) return HTTP.badRequest('Требуется номер изменения (rev)');
    if (body?.action !== 'accept' && body?.action !== 'decline' && body?.action !== 'cancel') {
      return HTTP.badRequest('action: accept | decline | cancel');
    }

    const order = await queryOne<{ id: string; client_id: string; conditer_id: string; org_id: string | null; status: string; order_number: string; total_minor: number; payment_reported_at: string | null }>(
      `select id, client_id, conditer_id, org_id, status, order_number, total_minor, payment_reported_at
       from public.orders where id = $1`,
      [id]
    );
    if (!order) return HTTP.notFound('Заказ не найден');
    const isClient = order.client_id === user.id;
    const sellerRole = isClient ? null : await conditerAccess(order, user.id);
    if (!isClient && !sellerRole) return HTTP.forbidden('Нет доступа к заказу');
    const myRole = isClient ? 'client' : 'conditer';

    return withTransaction(async (c) => {
      await c.query(`select id from public.orders where id = $1 for update`, [id]);
      const revision = (await c.query<{ id: string; rev: number; proposed_by: string; proposed_by_role: string; kind: string; status: string; changes: { price_minor?: number; note?: string | null }; full_tech: { stages?: { n: number; text: string; minutes: number | null; recipe_title: string }[] } | null }>(
        `select id, rev, proposed_by, proposed_by_role, kind, status, changes, full_tech
         from public.order_spec_revisions where order_id = $1 and rev = $2`,
        [id, rev]
      )).rows[0];
      if (!revision) return HTTP.notFound('Изменение не найдено');

      // Отменить может только автор изменения, и только пока оно не рассмотрено
      if (body.action === 'cancel') {
        if (revision.proposed_by !== user.id) return HTTP.forbidden('Отменить изменение может только его автор');
        if (revision.status !== 'proposed') return HTTP.conflict('Изменение уже рассмотрено', 'REVISION_DONE');
        await c.query(`update public.order_spec_revisions set status = 'cancelled', decided_by = $2, decided_at = now() where id = $1`, [revision.id, user.id]);
        await logAudit(user.id, 'order.spec_revision_cancel', 'order', id, { rev, order_number: order.order_number });
        return ok({ message: `Изменение №${rev} отменено автором` });
      }

      // Решение — противоположная сторона предложения
      if (revision.proposed_by_role === myRole) {
        return HTTP.forbidden('Решение по изменению принимает противоположная сторона', 'WRONG_DECIDER');
      }
      if (revision.status !== 'proposed') {
        return HTTP.conflict('Изменение уже рассмотрено', 'REVISION_DONE');
      }

      if (body.action === 'decline') {
        await c.query(`update public.order_spec_revisions set status = 'declined', decided_by = $2, decided_at = now() where id = $1`, [revision.id, user.id]);
        await logAudit(user.id, 'order.spec_revision_decline', 'order', id, { rev, kind: revision.kind, order_number: order.order_number });
        return ok({ message: `Изменение №${rev} отклонено — условия заказа остаются без изменений` });
      }

      // accept
      if (revision.kind === 'price') {
        if (!PRICE_STATUSES.includes(order.status) || order.payment_reported_at) {
          return HTTP.conflict('Изменение цены недоступно: оплата уже заявлена или заказ в производстве', 'PRICE_LOCKED');
        }
        const newPrice = Math.trunc(Number(revision.changes?.price_minor));
        if (!newPrice || newPrice <= 0) return HTTP.badRequest('В изменении нет корректной цены', 'BAD_PRICE');
        await c.query(`update public.orders set total_minor = $2, updated_at = now() where id = $1`, [id, newPrice]);
        await c.query(
          `update public.order_items set unit_price_minor = $2, total_minor = $2 where order_id = $1 and kind = 'custom'`,
          [id, newPrice]
        );
        await c.query(`update public.order_spec_revisions set status = 'accepted', decided_by = $2, decided_at = now() where id = $1`, [revision.id, user.id]);
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'order.spec_revision_accept','order',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ rev, kind: 'price', old_total_minor: order.total_minor, new_total_minor: newPrice, order_number: order.order_number })]);
        await c.query(`insert into public.outbox_events(event_type, payload) values ('order.spec_revision.accepted', $1::jsonb)`,
          [JSON.stringify({ order_id: id, rev, kind: 'price', total_minor: newPrice })]);
        return ok({ message: `Изменение №${rev} принято: цена заказа обновлена сервером (было ${order.total_minor / 100} ₽, стало ${newPrice / 100} ₽)` });
      }

      // composition: замена невыполненных этапов на этапы новой редакции
      if (!COMPOSITION_STATUSES.includes(order.status)) {
        return HTTP.conflict('Изменение состава недоступно в текущем статусе заказа', 'COMPOSITION_LOCKED');
      }
      const stages = Array.isArray(revision.full_tech?.stages) ? revision.full_tech!.stages! : [];
      if (stages.length === 0) {
        // Изменение без пересчёта технологии (текстовое пожелание): фиксируется как принятое,
        // технологию обязан пересчитать исполнитель следующим изменением с full_tech
        await c.query(`update public.order_spec_revisions set status = 'accepted', decided_by = $2, decided_at = now() where id = $1`, [revision.id, user.id]);
        await logAudit(user.id, 'order.spec_revision_accept', 'order', id, { rev, kind: 'composition', tech: false, order_number: order.order_number });
        return ok({ message: `Изменение №${rev} принято как договорённость. Исполнителю рекомендуется отправить обновлённую технологию.` });
      }
      await c.query(`delete from public.order_production_stages where order_id = $1 and done_at is null`, [id]);
      let n = 0;
      for (const st of stages.slice(0, 100)) {
        if (!st?.text) continue;
        n += 1;
        await c.query(
          `insert into public.order_production_stages(order_id, rev, n, title, minutes, recipe_title, source)
           values ($1, $2, $3, $4, $5, $6, 'revision') on conflict (order_id, rev, n) do nothing`,
          [id, rev, n, String(st.text).slice(0, 500), Number.isFinite(st.minutes) ? Math.round(st.minutes!) : null, String(st.recipe_title ?? '').slice(0, 200) || null]
        );
      }
      await c.query(`update public.order_spec_revisions set status = 'accepted', decided_by = $2, decided_at = now() where id = $1`, [revision.id, user.id]);
      await logAudit(user.id, 'order.spec_revision_accept', 'order', id, { rev, kind: 'composition', tech: true, stages: n, order_number: order.order_number });
      await c.query(`insert into public.outbox_events(event_type, payload) values ('order.spec_revision.accepted', $1::jsonb)`,
        [JSON.stringify({ order_id: id, rev, kind: 'composition', stages: n })]);
      return ok({ message: `Изменение №${rev} принято: производственная инструкция обновлена (этапы редакции ${rev}), выполненные этапы сохранены` });
    });
  });
}

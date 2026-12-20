// Предложение исполнителя на проект (ТЗ §3.6): цена, состав, срок, доставка, условия.
// Существенное содержание предложения неизменно (триггер cake_offers_immutable) — правки только новой версией.
// Лимит адресатов на заявку — до 5 (ТЗ §3.6, настраивается владельцем платформы через CAKE_OFFER_LIMIT).
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, rateLimit, clientIp } from '@/lib/http';
import { logAudit } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `builder-offer:${clientIp(req)}`, limit: 20, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      if (!user.permissions.includes('builder.offer')) return HTTP.forbidden('Отправлять предложения могут исполнители');

      const body = (await req.json().catch(() => null)) as
        { project_id?: string; price_rub?: string | number; price_minor?: number; composition?: string; lead_days?: number; delivery_terms?: string; notes?: string } | null;
      if (!body?.project_id) return HTTP.badRequest('Не указан проект');
      // Цена приходит строкой в рублях и парсится сервером целочисленно (Этап D)
      let priceMinor: number | null = null;
      if (body.price_rub != null && String(body.price_rub).trim() !== '') {
        priceMinor = parseAmountToMinorRub(body.price_rub);
        if (priceMinor == null) return HTTP.badRequest('Цена предложения: некорректная сумма', 'BAD_AMOUNT');
      } else if (body.price_minor != null) {
        priceMinor = Math.trunc(Number(body.price_minor));
      }
      if (!priceMinor || priceMinor <= 0) return HTTP.badRequest('Укажите цену предложения');
      if (!body.composition?.trim()) return HTTP.badRequest('Опишите состав и объём (ТЗ §3.6: каждый исполнитель отвечает собственным предложением)');

      const project = await queryOne<{ id: string; user_id: string; status: string }>(
        `select id, user_id, status from public.cake_projects where id = $1`, [body.project_id]
      );
      if (!project) return HTTP.notFound('Проект не найден');
      if (project.user_id === user.id) return HTTP.badRequest('Нельзя отвечать предложением на собственный проект', 'SELF_OFFER');
      if (project.status !== 'submitted' && project.status !== 'offer_received') {
        return HTTP.conflict('Проект закрыт для предложений', 'PROJECT_CLOSED');
      }
      const offerLimit = Number(process.env.CAKE_OFFER_LIMIT || 5);
      const { rows } = await withTransaction(async (c) =>
        c.query<{ n: number }>(`select count(*)::int as n from public.cake_offers where project_id = $1`, [project.id])
      );
      if ((rows[0]?.n ?? 0) >= offerLimit) {
        return HTTP.conflict(`Достигнут лимит предложений на заявку (${offerLimit})`, 'OFFER_LIMIT');
      }

      const offerId = await withTransaction(async (c) => {
        const res = await c.query<{ id: string }>(
          `insert into public.cake_offers(project_id, conditer_id, price_minor, composition, lead_days, delivery_terms, notes)
           values ($1,$2,$3,$4,$5,$6,$7) returning id`,
          [project.id, user.id, priceMinor, body.composition!.trim().slice(0, 2000),
           body.lead_days ?? null, body.delivery_terms?.trim().slice(0, 500) || null, body.notes?.trim().slice(0, 500) || null]
        );
        const id = res.rows[0]?.id;
        if (!id) throw new Error('OFFER_INSERT_NO_RESULT');
        await c.query(`update public.cake_projects set status = 'offer_received', updated_at = now() where id = $1 and status = 'submitted'`, [project.id]);
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.offer_create','cake_offer',$2,$3::jsonb)`,
          [user.id, id, JSON.stringify({ project_id: project.id, price_minor: priceMinor })]);
        return id;
      });

      return ok({
        offer_id: offerId,
        message: 'Предложение отправлено покупателю. После отправки его нельзя менять задним числом.',
      }, { status: 201 });
    }
  );
}

// Мои предложения (исполнитель): статус ответа покупателя
export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('builder.offer')) return HTTP.forbidden();
    const { rows } = await withTransaction(async (c) => c.query(
      `select o.id, o.project_id, o.price_minor, o.composition, o.lead_days, o.status, o.created_at,
              p.product_type, p.occasion, p.event_date, p.status as project_status,
              pr.display_name as client_name
       from public.cake_offers o
       join public.cake_projects p on p.id = o.project_id
       join public.profiles pr on pr.id = p.user_id
       where o.conditer_id = $1 order by o.created_at desc limit 50`,
      [user.id]
    ));
    return ok({ offers: rows });
  });
}

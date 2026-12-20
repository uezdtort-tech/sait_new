// Входящие заявки конструктора для исполнителей (conditer/studio — builder.offer, ТЗ §3.6).
// Массовый подбор адресатов ограничивается самим исполнителем: он видит открытые заявки и решает, на какие ответить.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('builder.offer')) return HTTP.forbidden('Инбокс заявок доступен исполнителям');
    const { rows } = await withTransaction(async (c) => c.query(
      `select p.id, p.product_type, p.occasion, p.event_date, p.guests, p.weight_hint, p.tiers,
              p.estimate_minor, p.budget_min_minor, p.budget_max_minor, p.city, p.delivery_method,
              p.delivery_window, p.palette, p.inscription, p.decorations, p.dietary, p.created_at,
              pr.display_name as client_name,
              (select count(*)::int from public.cake_offers o where o.project_id = p.id) as offers_total,
              (select count(*)::int from public.cake_offers o where o.project_id = p.id and o.conditer_id = $1) as my_offers
       from public.cake_projects p
       join public.profiles pr on pr.id = p.user_id
       where p.status in ('submitted', 'offer_received')
       order by p.created_at desc limit 60`,
      [user.id]
    ));
    return ok({ inbox: rows });
  });
}

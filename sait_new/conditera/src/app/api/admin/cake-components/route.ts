// Словарь конструктора (админ, builder.manage): список всех позиций + создание.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { can, logAudit } from '@/lib/rbac';
import { parseAmountToMinorRub } from '@/lib/money';

const KINDS = new Set(['shape', 'base', 'filling', 'soaking', 'coating', 'style', 'decor']);

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!can(user, 'builder.manage')) return HTTP.forbidden();
    const { rows } = await withTransaction(async (c) =>
      c.query(`select id, kind, slug, name, description, price_minor, price_unit, allergens, is_active, sort, updated_at,
                      -- Покрытие библиотеки для коммерческой эксплуатации:
                      coalesce((select count(*)::int from public.cake_component_recipes m where m.component_id = cc.id), 0) as linked_cards,
                      coalesce((select count(*)::int from public.cake_component_recipes m
                                join public.recipes r on r.id = m.recipe_id
                                where m.component_id = cc.id and r.moderation_state = 'approved' and r.is_public = true), 0) as linked_ready_cards,
                      (price_minor > 0) as has_tariff
               from public.cake_components cc order by kind, sort, name`)
    );
    return ok({ components: rows });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!can(user, 'builder.manage')) return HTTP.forbidden();
    const body = (await req.json().catch(() => null)) as
      { kind?: string; slug?: string; name?: string; description?: string; price_rub?: string | number; price_minor?: number; price_unit?: string; allergens?: string[]; sort?: number } | null;
    if (!body?.kind || !KINDS.has(body.kind)) return HTTP.badRequest('kind: shape|base|filling|soaking|coating|style|decor');
    if (!body.name?.trim() || !body.slug?.trim()) return HTTP.badRequest('Требуются slug и name');
    const slug = body.slug.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 60);
    const unit = body.price_unit === 'per_kg' ? 'per_kg' : 'fixed';
    let priceMinor = 0;
    if (body.price_rub != null && String(body.price_rub).trim() !== '') {
      priceMinor = parseAmountToMinorRub(body.price_rub) ?? -1;
      if (priceMinor < 0) return HTTP.badRequest('Цена: некорректная сумма', 'BAD_AMOUNT');
    } else if (body.price_minor != null) {
      priceMinor = Math.trunc(Number(body.price_minor));
      if (!Number.isSafeInteger(priceMinor) || priceMinor < 0) return HTTP.badRequest('Цена: некорректная сумма', 'BAD_AMOUNT');
    }
    const created = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.cake_components(kind, slug, name, description, price_minor, price_unit, allergens, sort)
         values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
        [body.kind, slug, body.name!.trim(), body.description?.trim() || null,
         priceMinor, unit,
         (body.allergens ?? []).map((a) => String(a).trim()).filter(Boolean).slice(0, 10),
         Math.min(999, Math.max(0, Math.round(body.sort ?? 100)))]
      );
      const id = res.rows[0]?.id;
      if (!id) throw new Error('COMPONENT_INSERT_NO_RESULT');
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'builder.component_create','cake_component',$2,$3::jsonb)`,
        [user!.id, id, JSON.stringify({ kind: body.kind, slug })]);
      return id;
    });
    return ok({ id: created, message: 'Позиция словаря добавлена' }, { status: 201 });
  });
}

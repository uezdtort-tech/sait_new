// Платежи поставщику (ТЗ §10): только ручная регистрация факта оплаты.
// Платёжного контура в системе нет — интерфейс помечает расчёты «зарегистрировано вручную»;
// фиктивные автоматические подтверждения не создаются.
import type { PoolClient } from 'pg';
import type { NextResponse } from 'next/server';
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import type { SessionUser } from '@/lib/auth/password';
import { procurementAccess, type ProcurementAccess } from '@/lib/procurement';
import { parseAmountToMinorRub } from '@/lib/money';

type PoPayLoad =
  | { error: NextResponse; po?: undefined; access?: undefined }
  | { error?: undefined; po: { id: string; status: string; number: string }; access: ProcurementAccess };

async function loadOwnedPo(c: PoolClient, poId: string, user: SessionUser, orgId: string | null): Promise<PoPayLoad> {
  const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
  if (!access) return { error: HTTP.forbidden('Закупочные документы доступны исполнителям') };
  const { scope } = access;
  const po = (await c.query<{ id: string; status: string; number: string }>(
    `select id, status::text as status, number from public.purchase_orders
     where id = $1 and ${scope.owner_scope === 'org' ? "owner_scope = 'org' and org_id = $2" : "owner_scope = 'user' and owner_user_id = $2"}`,
    [poId, scope.owner_scope === 'org' ? scope.org_id : scope.owner_user_id]
  )).rows[0];
  if (!po) return { error: HTTP.notFound('Закупочный документ не найден') };
  return { po, access };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { id } = await params;
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    return withTransaction(async (c) => {
      const loaded = await loadOwnedPo(c, id, user, orgId);
      if (loaded.error) return loaded.error;
      const rows = (await c.query(
        `select pp.id, pp.amount_minor, pp.paid_at, pp.method, pp.note, pp.created_at, p.display_name as created_by_name
         from public.purchase_payments pp join public.profiles p on p.id = pp.created_by
         where pp.po_id = $1 order by pp.paid_at desc limit 100`,
        [id]
      )).rows;
      const ordered = (await c.query<{ total: string }>(
        `select coalesce(sum(line_total_minor),0)::text as total from public.purchase_order_items where po_id = $1`,
        [id]
      )).rows[0]?.total ?? '0';
      const paid = rows.reduce((acc, r) => acc + Number((r as Record<string, unknown>).amount_minor ?? 0), 0);
      return ok({
        payments: rows,
        totals: {
          ordered_minor: Number(ordered),
          paid_minor: paid,
          balance_minor: Number(ordered) - paid,
          // платёжного контура нет: состояние расчётов — ручная регистрация
          confirmed_by_payment_system: false,
        },
      });
    });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `po-payment:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const { id } = await params;
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const orgId = typeof body.org_id === 'string' && body.org_id ? body.org_id : null;
      let amountMinor: number | null = null;
      if (body.amount_rub != null && String(body.amount_rub).trim() !== '') {
        amountMinor = parseAmountToMinorRub(String(body.amount_rub));
      } else if (body.amount_minor != null) {
        const p = Math.trunc(Number(body.amount_minor));
        amountMinor = Number.isInteger(p) && p > 0 ? p : null;
      }
      if (amountMinor == null || amountMinor <= 0) return HTTP.badRequest('Сумма оплаты: положительное число', 'BAD_AMOUNT');
      const method = ['cash', 'card', 'transfer', 'other'].includes(String(body.method)) ? String(body.method) : 'transfer';
      const paidAt = typeof body.paid_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.paid_at) ? body.paid_at : null;

      return withTransaction(async (c) => {
        const loaded = await loadOwnedPo(c, id, user, orgId);
        if (loaded.error) return loaded.error;
        if (loaded.po!.status === 'cancelled') return HTTP.conflict('Документ отменён — оплата недоступна', 'PO_CANCELLED');
        await c.query(
          `insert into public.purchase_payments(owner_scope, owner_user_id, org_id, po_id, amount_minor, paid_at, method, note, created_by)
           values ($1,$2,$3,$4,$5,coalesce($6::date, current_date),$7,$8,$9)`,
          [loaded.access!.scope.owner_scope, loaded.access!.scope.owner_user_id, loaded.access!.scope.org_id,
           id, amountMinor, paidAt, method,
           typeof body.note === 'string' ? body.note.trim().slice(0, 500) : null, user.id]
        );
        await c.query(
          `insert into public.purchase_order_events(po_id, actor_id, action, reason, payload)
           values ($1,$2,'note','регистрация оплаты',$3::jsonb)`,
          [id, user.id, JSON.stringify({ amount_minor: amountMinor, method, manual: true })]
        );
        return ok({ message: 'Оплата зарегистрирована вручную (платёжный контур не подтверждает её автоматически)' }, { status: 201 });
      });
    }
  );
}

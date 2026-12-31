// Приёмка поставки (ТЗ §4): фактические количества/цены/партии/сроки годности,
// расхождения (недопоставка, пересортица, брак, просрочка, расхождение цены, отказ).
// Публикация атомарна (транзакция): приёмка + строки + партии + складские операции;
// idempotency_key исключает двойное поступление при повторной отправке запроса.
// Складские остатки меняет только триггер warehouse_ops_apply — прямых UPDATE нет.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, clientIp } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { procurementAccess, postReceipt, type ReceiptLineInput } from '@/lib/procurement';
import { toBase, unitGroup } from '@/lib/units';

const REJECT_KINDS = new Set(['none', 'shortage', 'wrong_item', 'damaged', 'expired', 'price_variance', 'refused']);
const QUALITY_STATUSES = new Set(['available', 'pending_check', 'quarantine']);

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const orgId = url.searchParams.get('org_id');
    const poId = url.searchParams.get('po_id');

    return withTransaction(async (c) => {
      const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) }, orgId);
      if (!access) return HTTP.forbidden('Приёмка доступна исполнителям');
      const { scope } = access;
      const params: unknown[] = [];
      const ownerSql = scope.owner_scope === 'org'
        ? (params.push(scope.org_id), `r.owner_scope = 'org' and r.org_id = $${params.length}`)
        : (params.push(scope.owner_user_id), `r.owner_scope = 'user' and r.owner_user_id = $${params.length}`);
      let extra = '';
      if (poId) {
        params.push(poId);
        extra = `and r.po_id = $${params.length}`;
      }
      const rows = (await c.query(
        `select r.id, r.po_id, r.doc_no, r.doc_date, r.note, r.has_discrepancy, r.photos, r.created_at,
                s.name as supplier_name,
                (select count(*)::int from public.purchase_receipt_lines l where l.receipt_id = r.id) as lines_count,
                (select coalesce(sum(l.qty_accepted_base),0)::float8 from public.purchase_receipt_lines l where l.receipt_id = r.id) as accepted_base,
                (select coalesce(sum(l.qty_rejected_base),0)::float8 from public.purchase_receipt_lines l where l.receipt_id = r.id) as rejected_base,
                (select count(*)::int from public.purchase_receipt_lines l where l.receipt_id = r.id and l.reject_kind <> 'none') as discrepancies
         from public.purchase_receipts r
         join public.suppliers s on s.id = r.supplier_id
         where ${ownerSql} ${extra}
         order by r.created_at desc limit 100`,
        params
      )).rows;
      return ok({ scope, receipts: rows, can_act: access.canActProcurement });
    });
  });
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `receipt:${clientIp(req)}`, limit: 60, windowMs: 60_000 } },
    async () => {
      const user = await currentUser();
      if (!user) return HTTP.unauthorized();
      const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
      if (!body) return HTTP.badRequest('Некорректное тело запроса');
      const supplierId = typeof body.supplier_id === 'string' ? body.supplier_id : '';
      if (!supplierId) return HTTP.badRequest('Требуется supplier_id');
      const poId = typeof body.po_id === 'string' && body.po_id ? body.po_id : null;

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (!rawLines.length) return HTTP.badRequest('Добавьте хотя бы одну строку приёмки');
      const lines: ReceiptLineInput[] = [];
      for (const raw of rawLines.slice(0, 100)) {
        const rec = raw as Record<string, unknown>;
        const ingredientId = typeof rec.ingredient_id === 'string' ? rec.ingredient_id : '';
        if (!ingredientId) return HTTP.badRequest('lines[].ingredient_id требуется');

        // количества: «2.5 кг»-строки или числа в базовых единицах
        let acceptedBase: number;
        if (rec.qty_accepted_base != null) {
          acceptedBase = Number(rec.qty_accepted_base);
          if (!Number.isFinite(acceptedBase) || acceptedBase < 0) return HTTP.badRequest('lines[].qty_accepted_base: неотрицательное число');
        } else if (typeof rec.qty_accepted === 'string') {
          const parsed = parseQtyWithFactor(String(rec.qty_accepted), rec.purchase_unit ? String(rec.purchase_unit) : null, Number(rec.purchase_factor) || null);
          if (!parsed) return HTTP.badRequest(`lines[].qty_accepted: некорректное количество «${rec.qty_accepted}»`);
          acceptedBase = parsed;
        } else return HTTP.badRequest('lines[]: требуется qty_accepted или qty_accepted_base');

        let expectedBase = Number(rec.qty_expected_base);
        if (!Number.isFinite(expectedBase) || expectedBase < 0) expectedBase = 0;

        let rejectedBase = Number(rec.qty_rejected_base);
        if (!Number.isFinite(rejectedBase) || rejectedBase < 0) rejectedBase = 0;

        const rejectKind = typeof rec.reject_kind === 'string' && REJECT_KINDS.has(rec.reject_kind) ? rec.reject_kind : 'none';
        const quality = typeof rec.quality_status === 'string' && QUALITY_STATUSES.has(rec.quality_status)
          ? (rec.quality_status as 'available' | 'pending_check' | 'quarantine')
          : 'available';

        let unitPriceMinor: number | null = null;
        if (rec.unit_price_rub != null && String(rec.unit_price_rub).trim() !== '') {
          const { parseAmountToMinorRub } = await import('@/lib/money');
          unitPriceMinor = parseAmountToMinorRub(String(rec.unit_price_rub));
          if (unitPriceMinor == null) return HTTP.badRequest('Фактическая цена: некорректная сумма', 'BAD_AMOUNT');
        } else if (rec.unit_price_minor != null) {
          const p = Math.trunc(Number(rec.unit_price_minor));
          if (!Number.isInteger(p) || p < 0) return HTTP.badRequest('Фактическая цена: некорректная сумма', 'BAD_AMOUNT');
          unitPriceMinor = p;
        }

        lines.push({
          ingredient_id: ingredientId,
          po_item_id: typeof rec.po_item_id === 'string' && rec.po_item_id ? rec.po_item_id : null,
          qty_expected_base: Math.round(expectedBase * 1000) / 1000,
          qty_accepted_base: Math.round(acceptedBase * 1000) / 1000,
          qty_rejected_base: Math.round(rejectedBase * 1000) / 1000,
          reject_kind: rejectKind as ReceiptLineInput['reject_kind'],
          reject_reason: typeof rec.reject_reason === 'string' ? rec.reject_reason.trim().slice(0, 500) : null,
          unit_price_minor: unitPriceMinor,
          batch_no: typeof rec.batch_no === 'string' && rec.batch_no.trim() ? rec.batch_no.trim().slice(0, 100) : null,
          expires_at: typeof rec.expires_at === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rec.expires_at) ? rec.expires_at : null,
          storage: typeof rec.storage === 'string' && rec.storage.trim() ? rec.storage.trim().slice(0, 300) : null,
          quality_status: quality,
        });
      }
      const photos = Array.isArray(body.photos)
        ? body.photos.slice(0, 6).map((p: unknown) => {
            const rec = p as Record<string, unknown>;
            const u = typeof rec?.url === 'string' && rec.url.startsWith('/api/media/') ? rec.url.slice(0, 500) : null;
            return u ? { url: u, alt: typeof rec?.alt === 'string' ? rec.alt.slice(0, 120) : '' } : null;
          }).filter((x): x is { url: string; alt: string } => x != null)
        : [];

      return withTransaction(async (c) => {
        const access = await procurementAccess(c, { id: user.id, roles: user.roles, isPlatformAdmin: isAdminScoped(user) },
          typeof body.org_id === 'string' && body.org_id ? body.org_id : null);
        if (!access) return HTTP.forbidden('Приёмка доступна исполнителям');
        if (!access.canActProcurement) return HTTP.forbidden('Приёмка недоступна вашей роли');

        try {
          const res = await postReceipt(c, {
            scope: access.scope,
            po_id: poId,
            supplier_id: supplierId,
            doc_no: typeof body.doc_no === 'string' && body.doc_no.trim() ? body.doc_no.trim().slice(0, 100) : null,
            doc_date: typeof body.doc_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.doc_date) ? body.doc_date : null,
            note: typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : null,
            photos,
            lines,
            received_by: user.id,
            idempotency_key: typeof body.idempotency_key === 'string' && body.idempotency_key ? body.idempotency_key.slice(0, 200) : undefined,
          });
          await c.query(
            `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
             values ($1,'procurement.receipt_post','purchase_receipt',$2,$3::jsonb)`,
            [user.id, res.receipt_id, JSON.stringify({ created: res.created, lines: lines.length, batches: res.batch_ids.length, po_status: res.po_status ?? null })]
          );
          return ok({
            message: res.created
              ? `Приёмка зафиксирована: партий создано ${res.batch_ids.length}${res.po_status ? `, документ ${poStatusLabel(res.po_status)}` : ''}`
              : 'Приёмка уже была применена ранее (идемпотентный повтор)',
            receipt_id: res.receipt_id, created: res.created, batch_ids: res.batch_ids, po_status: res.po_status ?? null,
          }, { status: res.created ? 201 : 200 });
        } catch (e) {
          const msg = (e as { message?: string }).message ?? '';
          if (msg === 'SUPPLIER_FOREIGN') return HTTP.forbidden('Поставщик не принадлежит этому складу');
          if (msg === 'PO_NOT_FOUND') return HTTP.notFound('Закупочный документ не найден');
          if (msg === 'PO_SUPPLIER_MISMATCH') return HTTP.badRequest('Поставка не от поставщика этого документа');
          if (msg.startsWith('PO_NOT_SENT:')) {
            return HTTP.conflict('Приёмка по документу доступна после отправки поставщику (или оформите поставку без документа)', 'PO_NOT_SENT');
          }
          if (msg === 'RECEIPT_NO_LINES') return HTTP.badRequest('Приёмка без строк недопустима');
          if (msg === 'RECEIPT_NEGATIVE_QTY') return HTTP.badRequest('Количество приёмки не может быть отрицательным');
          if (msg === 'RECEIPT_EMPTY_LINE') return HTTP.badRequest('Строка приёмки без принятого/отклонённого количества требует хотя бы пояснения');
          throw e;
        }
      });
    }
  );
}

function poStatusLabel(s: string): string {
  const map: Record<string, string> = {
    partially_received: 'частично получен', received: 'получен',
  };
  return map[s] ? ` → ${map[s]}` : '';
}

// Парсинг «2.5 кг» с коэффициентом закупочной единицы (для ввода приёмки)
function parseQtyWithFactor(raw: string, unitHint: string | null, factor: number | null): number | null {
  const m = raw.trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(кг|г|гр|л|мл|шт|упак)?\.?$/i);
  if (!m?.[1]) return null;
  const qty = parseFloat(m[1]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const u = (m[2] ?? '').toLowerCase().replace('гр', 'г') || unitHint || '';
  const eff = factor && factor > 0 ? factor : unitFactor(u);
  if (!eff) return null;
  if (u === 'шт' || u === 'упак') return Math.round(qty * eff * 1000) / 1000;
  const base = toBase(qty, u);
  if (base) return Math.round(base.qty * 1000) / 1000;
  return Math.round(qty * eff * 1000) / 1000;
}

function unitFactor(u: string): number | null {
  if (u === 'кг' || u === 'л') return 1000;
  if (u === 'г' || u === 'мл') return 1;
  if (u === 'шт') return 1;
  if (u === 'упак') return null;
  return null;
}

void unitGroup;

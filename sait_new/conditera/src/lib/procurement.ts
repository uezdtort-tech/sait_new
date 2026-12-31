// Закупочный контур (ТЗ «Закупки, поставщики, партии, склад») — серверная логика поверх
// журнала warehouse_ops (единственная точка изменения остатков — триггер warehouse_ops_apply).
// Здесь: машина статусов закупочных документов (дублирует public.purchase_order_transition_allowed),
// атомарная приёмка с созданием партий и складских операций, FEFO-распределение списания
// по партиям, инвентаризация со снапшотом и идемпотентным подтверждением.
// Все функции принимают клиент транзакции (withTransaction) — атомарность обеспечивают
// вызывающие маршруты; блокировки строк (for update) сериализуют конкурентные операции.
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { OwnerScope } from '@/lib/warehouse';
import { scopeWhere } from '@/lib/warehouse';
import { insertWarehouseOp } from '@/lib/warehouse';

// ============ Статусы закупочного документа (§3) ============
export const PO_STATUSES = [
  'draft', 'prepared', 'approved', 'sent', 'confirmed', 'partially_received', 'received', 'cancelled',
] as const;
export type PoStatus = (typeof PO_STATUSES)[number];

export const PO_STATUS_LABELS: Record<PoStatus, string> = {
  draft: 'черновик',
  prepared: 'подготовлен',
  approved: 'согласован',
  sent: 'отправлен поставщику',
  confirmed: 'подтверждён поставщиком',
  partially_received: 'частично получен',
  received: 'получен',
  cancelled: 'отменён',
};

// Единственный владелец допустимых переходов (дублирует public.purchase_order_transition_allowed)
const PO_TRANSITIONS: Record<PoStatus, PoStatus[]> = {
  draft: ['prepared', 'cancelled'],
  prepared: ['approved', 'cancelled'],
  approved: ['sent', 'cancelled'],
  sent: ['confirmed', 'partially_received', 'received', 'cancelled'],
  confirmed: ['partially_received', 'received', 'cancelled'],
  partially_received: ['received', 'cancelled'],
  received: [],
  cancelled: [],
};

export function poTransitionAllowed(cur: PoStatus, nxt: PoStatus): boolean {
  return (PO_TRANSITIONS[cur] ?? []).includes(nxt);
}

// Статусы, в которых документ учитывается как «заказано у поставщика» (потребность §9)
export const PO_OPEN_STATUSES = ['draft', 'prepared', 'approved', 'sent', 'confirmed', 'partially_received'] as const;
// Статусы «ожидаемое поступление» (в пути): отправлен/подтверждён/частично получен
export const PO_INCOMING_STATUSES = ['sent', 'confirmed', 'partially_received'] as const;

export type PoLineInput = {
  ingredient_id: string;
  qty_purchase: number;        // количество в закупочной единице (>0)
  purchase_unit: string;       // кг/г/л/мл/шт/упак
  purchase_factor: number;     // базовых единиц в 1 закупочной единице (>0)
  supplier_item_id?: string | null;
  note?: string | null;
};

// Цена линии в копейках за закупочную единицу: целочисленный парсинг входа делает маршрут;
// здесь — снапшот предложенной цены поставщика (если не задана явно).
async function snapshotPrice(
  c: PoolClient,
  scope: OwnerScope,
  supplierId: string,
  ingredientId: string,
  supplierItemId: string | null
): Promise<{ price_minor: number | null; supplier_item_id: string | null; unit: string; factor: number }> {
  if (supplierItemId) {
    const r = await c.query<{ price_minor: number | null; purchase_unit: string; purchase_factor: string; ingredient_id: string }>(
      `select price_minor, purchase_unit, purchase_factor::text as purchase_factor, ingredient_id
       from public.supplier_items where id = $1 and supplier_id = $2 and is_active`,
      [supplierItemId, supplierId]
    );
    const row = r.rows[0];
    if (row && row.ingredient_id === ingredientId) {
      return {
        price_minor: row.price_minor,
        supplier_item_id: supplierItemId,
        unit: row.purchase_unit,
        factor: Number(row.purchase_factor),
      };
    }
  }
  const r = await c.query<{ price_minor: number | null; purchase_unit: string; purchase_factor: string }>(
    `select price_minor, purchase_unit, purchase_factor::text as purchase_factor
     from public.supplier_items
     where supplier_id = $1 and ingredient_id = $2 and is_active
     order by (price_minor is null) asc, updated_at desc limit 1`,
    [supplierId, ingredientId]
  );
  const row = r.rows[0];
  if (row) return { price_minor: row.price_minor, supplier_item_id: null, unit: row.purchase_unit, factor: Number(row.purchase_factor) };
  // нет ассортимента у поставщика — единицы берём из номенклатуры
  const ing = await c.query<{ purchase_unit: string; purchase_factor: string }>(
    `select purchase_unit, purchase_factor::text as purchase_factor from public.ingredients where id = $1`,
    [ingredientId]
  );
  return {
    price_minor: null,
    supplier_item_id: null,
    unit: ing.rows[0]?.purchase_unit ?? 'кг',
    factor: Number(ing.rows[0]?.purchase_factor ?? 1000),
  };
}

// Создание закупочного документа (черновик) с позициями. Идемпотентно по idempotency_key.
export async function createPurchaseOrder(
  c: PoolClient,
  args: {
    scope: OwnerScope;
    supplier_id: string;
    items: PoLineInput[];
    note?: string | null;
    expected_delivery_date?: string | null;
    created_by: string;
    idempotency_key?: string;
  }
): Promise<{ id: string; number: string; created: boolean }> {
  const key = args.idempotency_key ?? `po:${args.created_by}:${randomUUID()}`;
  const existing = await c.query<{ id: string; number: string }>(
    `select id, number from public.purchase_orders where idempotency_key = $1`,
    [key]
  );
  if (existing.rows[0]) return { id: existing.rows[0].id, number: existing.rows[0].number, created: false };

  // Поставщик должен принадлежать скоупу склада
  const sup = await c.query<{ n: number }>(
    `select count(*)::int as n from public.suppliers
     where id = $1 and (($2::uuid is not null and org_id = $2) or ($3::uuid is not null and owner_user_id = $3))`,
    [args.supplier_id, args.scope.org_id, args.scope.owner_user_id]
  );
  if ((sup.rows[0]?.n ?? 0) === 0) throw new Error('SUPPLIER_FOREIGN');

  if (!args.items.length) throw new Error('PO_NO_ITEMS');

  // Номер: последовательный в пределах скоупа за текущий день, уникальность гарантирует индекс.
  // Конфликт номера (параллельное создание) — повтор со следующим счётчиком (23505).
  const prefix = `ЗП-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  let number = '';
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 25; attempt++) {
    const seq = await c.query<{ n: string }>(
      `select count(*)::text as n from public.purchase_orders
       where ${args.scope.owner_scope === 'org' ? 'org_id = $1' : 'owner_user_id = $1'} and number like $2`,
      [args.scope.org_id ?? args.scope.owner_user_id, `${prefix}-%`]
    );
    const n = Number(seq.rows[0]?.n ?? 0) + attempt;
    number = `${prefix}-${String(n).padStart(3, '0')}`;
    try {
      const po = await c.query<{ id: string }>(
        `insert into public.purchase_orders(owner_scope, owner_user_id, org_id, number, supplier_id, status, note,
           expected_delivery_date, created_by, idempotency_key)
         values ($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9)
         returning id`,
        [
          args.scope.owner_scope, args.scope.owner_user_id, args.scope.org_id, number, args.supplier_id,
          args.note ?? null, args.expected_delivery_date ?? null, args.created_by, key,
        ]
      );
      const poId = po.rows[0]?.id;
      if (!poId) throw new Error('PO_INSERT_NO_RESULT');
      for (const item of args.items) {
        const snap = await snapshotPrice(c, args.scope, args.supplier_id, item.ingredient_id, item.supplier_item_id ?? null);
        const unit = item.purchase_unit || snap.unit;
        const factor = item.purchase_factor > 0 ? item.purchase_factor : snap.factor;
        const qtyBase = Math.round(item.qty_purchase * factor * 1000) / 1000;
        const lineTotal = snap.price_minor != null ? Math.round(item.qty_purchase * snap.price_minor) : null;
        await c.query(
          `insert into public.purchase_order_items(po_id, ingredient_id, supplier_item_id, qty_purchase, purchase_unit,
             purchase_factor, qty_base, unit_price_minor, line_total_minor, note)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [poId, item.ingredient_id, snap.supplier_item_id, item.qty_purchase, unit, factor, qtyBase, snap.price_minor, lineTotal, item.note ?? null]
        );
      }
      await c.query(
        `insert into public.purchase_order_events(po_id, actor_id, action, to_status, payload)
         values ($1,$2,'create','draft',$3::jsonb)`,
        [poId, args.created_by, JSON.stringify({ number, items: args.items.length })]
      );
      return { id: poId, number, created: true };
    } catch (e) {
      lastError = e;
      // 23505 — конфликт номера: повторяем со следующим счётчиком
      const code = (e as { code?: string }).code;
      if (code !== '23505') throw e;
    }
  }
  throw lastError ?? new Error('PO_NUMBER_EXHAUSTED');
}

// Смена статуса документа с записью события. Причина обязательна для отмены.
export async function transitionPurchaseOrder(
  c: PoolClient,
  args: { po_id: string; to: PoStatus; actor_id: string; reason?: string | null }
): Promise<{ from: PoStatus; to: PoStatus }> {
  const po = await c.query<{ id: string; status: PoStatus; owner_scope: string; org_id: string | null; owner_user_id: string | null }>(
    `select id, status, owner_scope, org_id, owner_user_id from public.purchase_orders where id = $1 for update`,
    [args.po_id]
  );
  const cur = po.rows[0]?.status;
  if (!cur) throw new Error('PO_NOT_FOUND');
  if (cur === args.to) return { from: cur, to: args.to }; // идемпотентный повтор смены статуса
  if (!poTransitionAllowed(cur, args.to)) {
    throw new Error(`PO_BAD_TRANSITION:${cur}->${args.to}`);
  }
  if (args.to === 'cancelled' && (!args.reason || !args.reason.trim())) throw new Error('PO_CANCEL_REASON_REQUIRED');
  await c.query(
    `update public.purchase_orders set status = $2 where id = $1`,
    [args.po_id, args.to]
  );
  await c.query(
    `insert into public.purchase_order_events(po_id, actor_id, action, from_status, to_status, reason)
     values ($1,$2,'status_change',$3,$4,$5)`,
    [args.po_id, args.actor_id, cur, args.to, args.reason ?? null]
  );
  return { from: cur, to: args.to };
}

// ============ FEFO (§5) ============
// Распределение количества по партиям: сначала ближайший срок годности среди доступных
// (status='available', не истёкшие). Блокирует строки партий for update — конкурентное
// списание одного остатка сериализуется. Недостаток партий → ошибка FEFO_INSUFFICIENT.
export type BatchAllocation = { batch_id: string; batch_no: string; qty_base: number; expires_at: string | null };

export class FefoInsufficient extends Error {
  constructor(public ingredientId: string, public missing: number) {
    super(`FEFO_INSUFFICIENT:${ingredientId}:${missing}`);
  }
}

export async function allocateBatchesFefo(
  c: PoolClient,
  scope: OwnerScope,
  ingredientId: string,
  qtyBase: number
): Promise<BatchAllocation[]> {
  const rows = await c.query<{
    id: string; batch_no: string; remaining_base: string; expires_at: string | null;
  }>(
    `select id, batch_no, remaining_base::text as remaining_base, expires_at::text as expires_at
     from public.ingredient_batches
     where ${scope.owner_scope === 'org' ? 'owner_scope = $1 and org_id = $2' : 'owner_scope = $1 and owner_user_id = $2'}
       and ingredient_id = $3
       and status = 'available'
       and (expires_at is null or expires_at >= current_date)
       and remaining_base > 0
     order by expires_at asc nulls last, created_at asc
     for update`,
    scope.owner_scope === 'org' ? ['org', scope.org_id, ingredientId] : ['user', scope.owner_user_id, ingredientId]
  );
  const plan: BatchAllocation[] = [];
  let need = Math.round(qtyBase * 1000) / 1000;
  for (const r of rows.rows) {
    if (need <= 0) break;
    const avail = Number(r.remaining_base);
    if (avail <= 0) continue;
    const take = Math.min(avail, need);
    plan.push({ batch_id: r.id, batch_no: r.batch_no, qty_base: Math.round(take * 1000) / 1000, expires_at: r.expires_at });
    need = Math.round((need - take) * 1000) / 1000;
  }
  if (need > 0) {
    throw new FefoInsufficient(ingredientId, need);
  }
  return plan;
}

// Списание с привязкой к партиям (§6): количество распределяется по партиям FEFO
// и на каждую часть пишется отдельная операция журнала с batch_id (прослеживаемость
// «заказ → этап → партия → поставщик»). Если партий нет/не хватает (остатки до внедрения
// партий), остаток списывается одной операцией без batch_id — как до этого этапа.
// Возвращает фактически списанное (для журнала этапа).
export async function writeoffWithBatches(
  c: PoolClient,
  args: {
    scope: OwnerScope;
    ingredient_id: string;
    op: 'writeoff' | 'writeoff_reserved';
    qty_base: number;
    order_id?: string | null;
    reservation_id?: string | null;
    stage_id?: string | null;
    reason: string;
    actor_id: string;
    idem_prefix: string; // база ключей: `${idem_prefix}:b${i}` и `${idem_prefix}:nobatch`
    batch_no?: string | null;
    expires_at?: string | null;
    unit_price_minor?: number | null;
    note?: string | null;
  }
): Promise<{ written: { batch_id: string | null; qty_base: number }[]; total: number }> {
  const written: { batch_id: string | null; qty_base: number }[] = [];
  let remaining = Math.round(args.qty_base * 1000) / 1000;
  let plan: BatchAllocation[] = [];
  try {
    plan = await allocateBatchesFefo(c, args.scope, args.ingredient_id, remaining);
  } catch (e) {
    if (!(e instanceof FefoInsufficient)) throw e;
    plan = []; // партий не хватает — весь объём уйдёт в операцию без партии (остатки до партий)
  }
  for (let i = 0; i < plan.length && remaining > 0; i++) {
    const part = plan[i];
    if (!part) break;
    await insertWarehouseOp(c, {
      scope: args.scope, ingredient_id: args.ingredient_id, op: args.op, qty_base: part.qty_base,
      batch_id: part.batch_id, batch_no: part.batch_no,
      order_id: args.order_id ?? null, reservation_id: args.reservation_id ?? null, stage_id: args.stage_id ?? null,
      reason: args.reason, actor_id: args.actor_id, idempotency_key: `${args.idem_prefix}:b${i}`,
      note: args.note ?? null, expires_at: part.expires_at,
    });
    written.push({ batch_id: part.batch_id, qty_base: part.qty_base });
    remaining = Math.round((remaining - part.qty_base) * 1000) / 1000;
  }
  if (remaining > 0) {
    await insertWarehouseOp(c, {
      scope: args.scope, ingredient_id: args.ingredient_id, op: args.op, qty_base: remaining,
      order_id: args.order_id ?? null, reservation_id: args.reservation_id ?? null, stage_id: args.stage_id ?? null,
      reason: args.reason, actor_id: args.actor_id, idempotency_key: `${args.idem_prefix}:nobatch`,
      note: args.note ?? null, batch_no: args.batch_no ?? null, expires_at: args.expires_at ?? null,
      unit_price_minor: args.unit_price_minor ?? null,
    });
    written.push({ batch_id: null, qty_base: remaining });
  }
  return { written, total: Math.round(args.qty_base * 1000) / 1000 };
}

// ============ Приёмка (§4) ============
export type ReceiptLineInput = {
  ingredient_id: string;
  po_item_id?: string | null;
  qty_expected_base?: number;         // по документу (0 — внеплановая)
  qty_accepted_base: number;          // принято фактически (>=0)
  qty_rejected_base?: number;         // отклонено (брак/просрочка/пересортица)
  reject_kind?: 'none' | 'shortage' | 'wrong_item' | 'damaged' | 'expired' | 'price_variance' | 'refused';
  reject_reason?: string | null;
  unit_price_minor?: number | null;   // фактическая цена за закупочную единицу
  batch_no?: string | null;           // партия из накладной (дубликат — авто-суффикс)
  expires_at?: string | null;         // YYYY-MM-DD
  storage?: string | null;
  quality_status?: 'available' | 'pending_check' | 'quarantine'; // по умолчанию available
};

export type ReceiptResult = {
  receipt_id: string;
  created: boolean;                    // false — идемпотентный повтор
  batch_ids: string[];
  po_status?: PoStatus;
};

const ROUND3 = (x: number) => Math.round(x * 1000) / 1000;

// Публикация приёмки: заголовок + строки + партии + складские операции атомарно.
// Повтор с тем же idempotency_key возвращает существующую приёмку (двойного поступления нет).
export async function postReceipt(
  c: PoolClient,
  args: {
    scope: OwnerScope;
    po_id?: string | null;
    supplier_id: string;
    doc_no?: string | null;
    doc_date?: string | null;
    note?: string | null;
    photos?: { url: string; alt?: string }[];
    lines: ReceiptLineInput[];
    received_by: string;
    idempotency_key?: string;
  }
): Promise<ReceiptResult> {
  const key = args.idempotency_key ?? `receipt:${args.received_by}:${randomUUID()}`;
  const existing = await c.query<{ id: string; po_id: string | null }>(
    `select id, po_id from public.purchase_receipts where idempotency_key = $1`,
    [key]
  );
  if (existing.rows[0]) {
    const batches = await c.query<{ batch_id: string }>(
      `select batch_id from public.purchase_receipt_lines where receipt_id = $1 and batch_id is not null`,
      [existing.rows[0].id]
    );
    return {
      receipt_id: existing.rows[0].id,
      created: false,
      batch_ids: batches.rows.map((b) => b.batch_id),
    };
  }

  if (!args.lines.length) throw new Error('RECEIPT_NO_LINES');

  // Поставщик принадлежит скоупу
  const sup = await c.query<{ n: number }>(
    `select count(*)::int as n from public.suppliers
     where id = $1 and (($2::uuid is not null and org_id = $2) or ($3::uuid is not null and owner_user_id = $3))`,
    [args.supplier_id, args.scope.org_id, args.scope.owner_user_id]
  );
  if ((sup.rows[0]?.n ?? 0) === 0) throw new Error('SUPPLIER_FOREIGN');

  // Закупочный документ: тот же скоуп и поставщик; приёмка разрешена только после отправки
  let poStatus: PoStatus | null = null;
  if (args.po_id) {
    const po = await c.query<{ id: string; status: PoStatus; supplier_id: string }>(
      `select id, status::text as status, supplier_id from public.purchase_orders where id = $1 for update`,
      [args.po_id]
    );
    const row = po.rows[0];
    if (!row) throw new Error('PO_NOT_FOUND');
    if (row.supplier_id !== args.supplier_id) throw new Error('PO_SUPPLIER_MISMATCH');
    if (!['sent', 'confirmed', 'partially_received'].includes(row.status)) {
      throw new Error(`PO_NOT_SENT:${row.status}`);
    }
    poStatus = row.status;
  }

  const receipts = await c.query<{ id: string }>(
    `insert into public.purchase_receipts(owner_scope, owner_user_id, org_id, po_id, supplier_id, doc_no, doc_date,
       note, photos, received_by, idempotency_key)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
     returning id`,
    [
      args.scope.owner_scope, args.scope.owner_user_id, args.scope.org_id, args.po_id ?? null, args.supplier_id,
      args.doc_no ?? null, args.doc_date ?? null, args.note ?? null,
      JSON.stringify(args.photos ?? []), args.received_by, key,
    ]
  );
  const receiptId = receipts.rows[0]?.id;
  if (!receiptId) throw new Error('RECEIPT_INSERT_NO_RESULT');
  const batchIds: string[] = [];
  let hasDiscrepancy = false;

  for (let i = 0; i < args.lines.length; i++) {
    const line = args.lines[i];
    if (!line) continue;
    const accepted = ROUND3(line.qty_accepted_base);
    const rejected = ROUND3(line.qty_rejected_base ?? 0);
    const expected = ROUND3(line.qty_expected_base ?? 0);
    if (accepted < 0 || rejected < 0) throw new Error('RECEIPT_NEGATIVE_QTY');
    if (accepted === 0 && rejected === 0 && !line.reject_reason) throw new Error('RECEIPT_EMPTY_LINE');
    const rejectKind = line.reject_kind ?? (rejected > 0 ? 'refused' : 'none');
    const discrepancy =
      rejected > 0 ||
      rejectKind !== 'none' ||
      (expected > 0 && accepted + rejected < expected);
    if (discrepancy) hasDiscrepancy = true;

    // Партия: указанный номер уникален в скоупе; при дубликате — детерминированный суффикс
    let batchNo = line.batch_no?.trim() || null;
    if (accepted > 0) {
      if (!batchNo) batchNo = `Б-${receiptId.slice(0, 8)}-${i + 1}`;
      let finalNo = batchNo;
      // Проверка дубликата номера партии с детерминированным авто-суффиксом (-2, -3, …)
      for (let suffix = 2; ; suffix++) {
        const dup = await c.query<{ id: string }>(
          args.scope.owner_scope === 'org'
            ? `select id from public.ingredient_batches where owner_scope = 'org' and org_id = $1 and ingredient_id = $2 and batch_no = $3`
            : `select id from public.ingredient_batches where owner_scope = 'user' and owner_user_id = $1 and ingredient_id = $2 and batch_no = $3`,
          [args.scope.org_id ?? args.scope.owner_user_id, line.ingredient_id, finalNo]
        );
        if (!dup.rows[0]) break;
        finalNo = `${batchNo}-${suffix}`;
      }
      const quality = line.quality_status ?? 'available';
      const batch = await c.query<{ id: string }>(
        `insert into public.ingredient_batches(owner_scope, owner_user_id, org_id, ingredient_id, supplier_id,
           batch_no, qty_base, remaining_base, unit_price_minor, purchase_unit, purchase_factor, expires_at,
           storage, status, po_id, receipt_id, doc_no, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
         returning id`,
        [
          args.scope.owner_scope, args.scope.owner_user_id, args.scope.org_id, line.ingredient_id, args.supplier_id,
          finalNo, accepted, line.unit_price_minor ?? null, null, null, line.expires_at ?? null,
          line.storage ?? null, quality, args.po_id ?? null, receiptId, args.doc_no ?? null, args.received_by,
        ]
      );
      const batchId = batch.rows[0]?.id;
      if (!batchId) throw new Error('BATCH_INSERT_NO_RESULT');
      batchIds.push(batchId);

      // Складская операция поступления (остатки меняет триггер) — идемпотентный ключ на строку
      await c.query(
        `insert into public.warehouse_ops(owner_scope, owner_user_id, org_id, ingredient_id, op, qty_base,
           batch_no, expires_at, reason, unit_price_minor, supplier_id, doc_no, batch_id, idempotency_key, actor_id, note)
         values ($1,$2,$3,$4,'purchase',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          args.scope.owner_scope, args.scope.owner_user_id, args.scope.org_id, line.ingredient_id, accepted,
          finalNo, line.expires_at ?? null, args.doc_no ? `приёмка по накладной ${args.doc_no}` : 'приёмка поставки',
          line.unit_price_minor ?? null, args.supplier_id, args.doc_no ?? null, batchId,
          `receipt:${receiptId}:line${i}`, args.received_by, args.note ?? null,
        ]
      );

      // История предложенных цен поставщика и закупочная цена кондитера (§2, §10)
      if (line.unit_price_minor != null) {
        // партия хранит фактическую цену отдельно от справочной (уже записана при вставке партии)
        // история цен поставщика — если позиция из его ассортимента
        const si = await c.query<{ id: string }>(
          `select si.id from public.supplier_items si
           where si.supplier_id = $1 and si.ingredient_id = $2`,
          [args.supplier_id, line.ingredient_id]
        );
        if (si.rows[0]) {
          await c.query(
            `insert into public.supplier_item_prices(supplier_item_id, price_minor, note, created_by)
             values ($1,$2,$3,$4)`,
            [si.rows[0].id, line.unit_price_minor, `приёмка ${args.doc_no ?? receiptId.slice(0, 8)}`, args.received_by]
          );
          await c.query(`update public.supplier_items set price_minor = $2, updated_at = now() where id = $1`, [si.rows[0].id, line.unit_price_minor]);
        }
        // закупочная цена кондитера/организации: история + текущая справочная для своих позиций
        const ing = await c.query<{ scope: string; purchase_unit: string; purchase_factor: string }>(
          `select scope, purchase_unit, purchase_factor::text as purchase_factor from public.ingredients where id = $1`,
          [line.ingredient_id]
        );
        const iRow = ing.rows[0];
        if (iRow) {
          await c.query(
            `insert into public.ingredient_prices(ingredient_id, price_minor, purchase_unit, purchase_factor, source, doc_no,
               owner_scope, org_id, owner_user_id, created_by)
             values ($1,$2,$3,$4,'приёмка',$5,$6,$7,$8,$9)`,
            [line.ingredient_id, line.unit_price_minor, iRow.purchase_unit, iRow.purchase_factor, args.doc_no ?? null,
             args.scope.owner_scope, args.scope.org_id, args.scope.owner_user_id, args.received_by]
          );
          if (iRow.scope !== 'global') {
            await c.query(`update public.ingredients set price_minor = $2, price_at = now() where id = $1`, [line.ingredient_id, line.unit_price_minor]);
          }
        }
      }

      // Строка приёмки
      await c.query(
        `insert into public.purchase_receipt_lines(receipt_id, po_item_id, ingredient_id, qty_expected_base,
           qty_accepted_base, qty_rejected_base, reject_kind, reject_reason, unit_price_minor, batch_no, expires_at,
           storage, batch_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [receiptId, line.po_item_id ?? null, line.ingredient_id, expected, accepted, rejected, rejectKind,
         line.reject_reason ?? null, line.unit_price_minor ?? null, finalNo, line.expires_at ?? null, line.storage ?? null, batchId]
      );

      if (quality !== 'available') {
        await c.query(
          `insert into public.batch_events(batch_id, actor_id, action, reason, payload)
           values ($1,$2,$3,$4,'{}'::jsonb)`,
          [batchId, args.received_by, quality === 'quarantine' ? 'quarantine' : 'note',
           quality === 'quarantine' ? 'Принято в карантин при приёмке' : 'Ожидает проверки качества при приёмке']
        );
      }
    } else {
      // строка без принятого количества — только фиксация расхождения
      await c.query(
        `insert into public.purchase_receipt_lines(receipt_id, po_item_id, ingredient_id, qty_expected_base,
           qty_accepted_base, qty_rejected_base, reject_kind, reject_reason, unit_price_minor, batch_no, expires_at, storage)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [receiptId, line.po_item_id ?? null, line.ingredient_id, expected, 0, rejected, rejectKind,
         line.reject_reason ?? null, line.unit_price_minor ?? null, null, line.expires_at ?? null, line.storage ?? null]
      );
    }
  }

  await c.query(`update public.purchase_receipts set has_discrepancy = $2 where id = $1`, [receiptId, hasDiscrepancy]);

  // Статус закупочного документа: все позиции закрыты → received; есть принятое → partially_received.
  // Принятое считаем по приёмкам документа (строки могут не ссылаться на po_item_id —
  // приёмка «по документу» без построчного соответствия), это честная фактическая поставка.
  let newPoStatus: PoStatus | undefined;
  if (args.po_id) {
    const totals = await c.query<{ ordered: string; accepted: string }>(
      `select (select coalesce(sum(qty_base),0) from public.purchase_order_items where po_id = $1)::text as ordered,
              (select coalesce(sum(l.qty_accepted_base),0) from public.purchase_receipt_lines l
                 join public.purchase_receipts r on r.id = l.receipt_id
                where r.po_id = $1)::text as accepted`,
      [args.po_id]
    );
    const ordered = Number(totals.rows[0]?.ordered ?? 0);
    const acceptedTotal = Number(totals.rows[0]?.accepted ?? 0);
    if (ordered > 0 && acceptedTotal >= ordered && poStatus && poTransitionAllowed(poStatus, 'received')) {
      newPoStatus = 'received';
    } else if (acceptedTotal > 0 && poStatus && poTransitionAllowed(poStatus, 'partially_received') && poStatus !== 'partially_received') {
      newPoStatus = 'partially_received';
    }
    if (newPoStatus) {
      await c.query(`update public.purchase_orders set status = $2 where id = $1`, [args.po_id, newPoStatus]);
      await c.query(
        `insert into public.purchase_order_events(po_id, actor_id, action, from_status, to_status, reason)
         values ($1,$2,'status_change',$3,$4,$5)`,
        [args.po_id, args.received_by, poStatus, newPoStatus, hasDiscrepancy ? 'приёмка с расхождениями' : 'приёмка поставки']
      );
    }
  }

  return { receipt_id: receiptId, created: true, batch_ids: batchIds, po_status: newPoStatus };
}

// ============ Инвентаризация (§8) ============
export async function createInventorySession(
  c: PoolClient,
  args: {
    scope: OwnerScope;
    title?: string;
    filter_note?: string | null;
    ingredient_ids?: string[] | null; // null — все позиции с остатком/движениями
    created_by: string;
    idempotency_key?: string;
  }
): Promise<{ id: string; lines: number; created: boolean }> {
  const key = args.idempotency_key ?? `inv:${args.created_by}:${randomUUID()}`;
  const existing = await c.query<{ id: string }>(
    `select id from public.inventory_sessions where idempotency_key = $1`,
    [key]
  );
  if (existing.rows[0]) {
    const lines = await c.query<{ n: string }>(
      `select count(*)::text as n from public.inventory_lines where session_id = $1`,
      [existing.rows[0].id]
    );
    return { id: existing.rows[0].id, lines: Number(lines.rows[0]?.n ?? 0), created: false };
  }

  const stockParams: unknown[] =
    args.scope.owner_scope === 'org' ? ['org', args.scope.org_id] : ['user', args.scope.owner_user_id];
  let filterSql = '';
  if (args.ingredient_ids?.length) {
    stockParams.push(args.ingredient_ids);
    filterSql = `and s.ingredient_id = any($${stockParams.length}::uuid[])`;
  }
  const snap = await c.query<{ ingredient_id: string; physical_base: string; reserved_base: string }>(
    `select s.ingredient_id, s.physical_base::text as physical_base, s.reserved_base::text as reserved_base
     from public.ingredient_stock s
     where s.owner_scope = $1 and ${args.scope.owner_scope === 'org' ? 's.org_id = $2' : 's.owner_user_id = $2'}
       and s.physical_base <> 0 ${filterSql}
     order by s.ingredient_id`,
    stockParams
  );
  const snapshot = snap.rows.map((r) => ({ ingredient_id: r.ingredient_id, expected_base: Number(r.physical_base) }));
  if (!snapshot.length) throw new Error('INVENTORY_EMPTY_SCOPE');

  const ins = await c.query<{ id: string }>(
    `insert into public.inventory_sessions(owner_scope, owner_user_id, org_id, title, filter_note, status,
       expected_snapshot, created_by, idempotency_key)
     values ($1,$2,$3,$4,$5,'counting',$6::jsonb,$7,$8)
     returning id`,
    [
      args.scope.owner_scope, args.scope.owner_user_id, args.scope.org_id,
      args.title?.trim().slice(0, 200) || 'Инвентаризация', args.filter_note ?? null,
      JSON.stringify(snapshot), args.created_by, key,
    ]
  );
  const sessionId = ins.rows[0]?.id;
  if (!sessionId) throw new Error('INVENTORY_INSERT_NO_RESULT');
  for (const line of snapshot) {
    await c.query(
      `insert into public.inventory_lines(session_id, ingredient_id, expected_base) values ($1,$2,$3)`,
      [sessionId, line.ingredient_id, line.expected_base]
    );
  }
  return { id: sessionId, lines: snapshot.length, created: true };
}

// Ввод фактических количеств (строки с counted=null остаются непосчитанными)
export async function submitInventoryCounts(
  c: PoolClient,
  sessionId: string,
  counts: { ingredient_id: string; counted_base: number; reason?: string | null }[]
): Promise<{ updated: number }> {
  const sess = await c.query<{ id: string; status: string }>(
    `select id, status from public.inventory_sessions where id = $1 for update`,
    [sessionId]
  );
  const row = sess.rows[0];
  if (!row) throw new Error('INVENTORY_NOT_FOUND');
  if (row.status === 'confirmed') throw new Error('INVENTORY_ALREADY_CONFIRMED');
  if (row.status === 'cancelled') throw new Error('INVENTORY_CANCELLED');
  let updated = 0;
  for (const cnt of counts) {
    if (!Number.isFinite(cnt.counted_base) || cnt.counted_base < 0) throw new Error('INVENTORY_BAD_COUNT');
    const r = await c.query<{ id: string }>(
      `update public.inventory_lines set counted_base = $3, reason = coalesce($4, reason)
       where session_id = $1 and ingredient_id = $2 returning id`,
      [sessionId, cnt.ingredient_id, ROUND3(cnt.counted_base), cnt.reason ?? null]
    );
    if (r.rows[0]) updated++;
  }
  return { updated };
}

// Подтверждение инвентаризации: ожидаемый остаток пересчитывается по текущему физическому
// (учёт параллельных операций между снапшотом и подтверждением), расхождение → одна
// корректирующая операция на строку с детерминированным ключом (повтор не дублирует).
export async function confirmInventory(
  c: PoolClient,
  args: { session_id: string; actor_id: string; reason?: string | null; idempotency_key?: string }
): Promise<{ confirmed: boolean; adjustments: number; total_delta_base: number }> {
  const key = args.idempotency_key ?? `inventory-confirm:${args.session_id}`;
  const existing = await c.query<{ id: string }>(
    `select id from public.inventory_sessions where id = $1 and status = 'confirmed'`,
    [args.session_id]
  );
  if (existing.rows[0]) return { confirmed: true, adjustments: 0, total_delta_base: 0 };

  const sess = await c.query<{ id: string; status: string; owner_scope: string; org_id: string | null; owner_user_id: string | null }>(
    `select id, status, owner_scope, org_id, owner_user_id from public.inventory_sessions where id = $1 for update`,
    [args.session_id]
  );
  const sessRow = sess.rows[0];
  if (!sessRow) throw new Error('INVENTORY_NOT_FOUND');
  if (sessRow.status === 'confirmed') return { confirmed: true, adjustments: 0, total_delta_base: 0 };
  if (sessRow.status === 'cancelled') throw new Error('INVENTORY_CANCELLED');
  const scope: OwnerScope =
    sessRow.owner_scope === 'org'
      ? { owner_scope: 'org', org_id: sessRow.org_id!, owner_user_id: null }
      : { owner_scope: 'user', owner_user_id: sessRow.owner_user_id!, org_id: null };

  const lines = await c.query<{ id: string; ingredient_id: string; counted_base: string | null; reason: string | null }>(
    `select id, ingredient_id, counted_base::text as counted_base, reason
     from public.inventory_lines where session_id = $1 and counted_base is not null for update`,
    [args.session_id]
  );
  let adjustments = 0;
  let totalDelta = 0;
  for (const line of lines.rows) {
    const counted = Number(line.counted_base);
    // текущий физический остаток под блокировкой строки
    const st = await c.query<{ physical_base: string }>(
      `select physical_base::text as physical_base from public.ingredient_stock
       where ${scope.owner_scope === 'org' ? 'owner_scope = $1 and org_id = $2' : 'owner_scope = $1 and owner_user_id = $2'}
         and ingredient_id = $3 for update`,
      scope.owner_scope === 'org' ? ['org', scope.org_id, line.ingredient_id] : ['user', scope.owner_user_id, line.ingredient_id]
    );
    if (!st.rows[0]) continue; // остатка нет и не было на момент снапшота, а строка посчитана — не корректируем
    const current = Number(st.rows[0].physical_base);
    const delta = ROUND3(counted - current);
    if (delta === 0) continue;
    const reason = line.reason?.trim() || args.reason?.trim() || 'инвентаризация: расхождение учётного и фактического';
    await c.query(
      `insert into public.warehouse_ops(owner_scope, owner_user_id, org_id, ingredient_id, op, qty_base, reason,
         idempotency_key, actor_id, note)
       values ($1,$2,$3,$4,'adjustment',$5,$6,$7,$8,$9)`,
      [
        scope.owner_scope, scope.owner_user_id, scope.org_id, line.ingredient_id, delta, reason,
        `inventory:${args.session_id}:${line.id}`, args.actor_id, `инвентаризация (учётный ${current} → фактический ${counted})`,
      ]
    );
    adjustments++;
    totalDelta += delta;
  }
  await c.query(
    `update public.inventory_sessions set status = 'confirmed', confirmed_by = $2, confirmed_at = now() where id = $1`,
    [args.session_id, args.actor_id]
  );
  return { confirmed: true, adjustments, total_delta_base: ROUND3(totalDelta) };
}

// ============ Доступ к закупочному контуру (§12) ============
// Все проверки — серверные: роль организации приходит из SQL (org_member_role),
// клиентский org_id не является доказательством прав. RLS — вторая линия обороны.
export type ProcurementAccess = {
  scope: OwnerScope;
  orgRole: string | null;           // null — личный склад частного кондитера
  canManageSuppliers: boolean;      // справочник поставщиков и ассортимента (owner/admin/manager)
  canActProcurement: boolean;       // заказы поставщику, приёмка, платежи, партии (owner/admin/manager/executor)
  canApprove: boolean;              // согласование/отправка, подтверждение инвентаризации, разблокировка (owner/admin/manager)
};

const WORKSHOP_ROLES = ['conditer', 'studio', 'admin', 'super_admin'];

export function hasWorkshopRole(user: { roles: string[] }): boolean {
  return WORKSHOP_ROLES.some((r) => user.roles.includes(r));
}

export async function procurementAccess(
  c: PoolClient,
  user: { id: string; roles: string[]; isPlatformAdmin: boolean },
  explicitOrgId?: string | null
): Promise<ProcurementAccess | null> {
  if (!hasWorkshopRole(user)) return null;
  let scope: OwnerScope | null = null;
  let orgRole: string | null = null;
  if (explicitOrgId) {
    const r = await c.query<{ role: string | null }>(
      `select public.org_member_role($1::uuid, $2::uuid) as role`,
      [explicitOrgId, user.id]
    );
    orgRole = r.rows[0]?.role ?? null;
    if (!orgRole) return null;
    scope = { owner_scope: 'org', org_id: explicitOrgId, owner_user_id: null };
  } else {
    const orgs = await c.query<{ organization_id: string }>(
      `select organization_id from public.organization_members
       where user_id = $1 and status = 'active' order by created_at desc limit 1`,
      [user.id]
    );
    const orgId = orgs.rows[0]?.organization_id ?? null;
    if (orgId) {
      const r = await c.query<{ role: string | null }>(
        `select public.org_member_role($1::uuid, $2::uuid) as role`,
        [orgId, user.id]
      );
      orgRole = r.rows[0]?.role ?? null;
      if (!orgRole) return null;
      scope = { owner_scope: 'org', org_id: orgId, owner_user_id: null };
    } else {
      scope = { owner_scope: 'user', owner_user_id: user.id, org_id: null };
    }
  }
  const isUserScope = scope.owner_scope === 'user';
  const ownerOrAdmin = orgRole === 'owner' || orgRole === 'admin';
  const manager = orgRole === 'manager';
  const executor = orgRole === 'executor';
  return {
    scope,
    orgRole,
    // справочник поставщиков/ассортимента: owner/admin/manager (в личном скоупе — сам кондитер)
    canManageSuppliers: isUserScope || ownerOrAdmin || manager,
    // заказы поставщику, приёмка, платежи, партии: все активные роли, кроме наблюдателя
    canActProcurement: isUserScope || ownerOrAdmin || manager || executor,
    // согласование/отправка документов, подтверждение инвентаризации, разблокировка партий
    canApprove: isUserScope || ownerOrAdmin || manager,
  };
}

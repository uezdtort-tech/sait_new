// Product MCP / tool gateway (ТЗ 3.1 §4.5, мастер-промпт §15.2):
// типизированные backend-инструменты для AI. Не SQL-доступ. Каждая команда повторно проверяет
// личность/роль/владение, RLS — последняя линия защиты; каждый вызов журналируется (ai_tool_calls).
import { query, queryOne, withTransaction } from '@/lib/db';
import { hybridSearch, knowledgeScopeFromUser, type RetrievedChunk } from '@/lib/rag/retrieval';
import type { SessionUser } from '@/lib/auth/password';

export type ToolResult = { ok: boolean; data?: unknown; error?: string; sources?: RetrievedChunk[] };

export type ToolDefinition = {
  name: string;
  description: string;
  example: string;
  run: (user: SessionUser | null, args: Record<string, unknown>, correlationId: string) => Promise<ToolResult>;
};

// ---------- Инструменты ----------

const searchCatalog: ToolDefinition = {
  name: 'search_catalog',
  description: 'Поиск по каталогу: название, состав, начинки, категория. Не обещает наличие и цену вне карточки.',
  example: '{"q": "медовик"}',
  run: async (_user, args) => {
    const q = String(args.q ?? '').trim();
    if (!q) return { ok: false, error: 'Пустой запрос' };
    const rows = await query(
      `select p.title, p.slug, p.price_minor, pr.display_name as conditer_name, p.min_lead_hours
       from public.products p join public.profiles pr on pr.id = p.conditer_id
       where p.is_active = true and p.moderation_state = 'approved'
         and (p.title ilike '%' || $1 || '%' or p.description ilike '%' || $1 || '%')
       limit 6`,
      [q]
    );
    return { ok: true, data: rows.map((r) => ({ title: r.title, slug: r.slug, price: `${(Number(r.price_minor) / 100).toFixed(0)} ₽`, conditer: r.conditer_name, lead_hours: r.min_lead_hours })) };
  },
};

const getOwnOrders: ToolDefinition = {
  name: 'get_own_order_status',
  description: 'Статусы СОБСТВЕННЫХ заказов пользователя (покупатель или кондитер). Чужие ID отклоняются сервером.',
  example: '{"order_id": "uuid"}',
  run: async (user, args) => {
    if (!user) return { ok: false, error: 'Требуется вход' };
    const orderId = typeof args.order_id === 'string' ? args.order_id : null;
    if (orderId) {
      const row = await queryOne(
        `select o.id, o.status, o.total_minor, o.payment_method_hint,
                case when o.client_id = $2 then 'вы покупатель' else 'вы исполнитель' end as my_role
         from public.orders o where o.id = $1 and ($2 = o.client_id or $2 = o.conditer_id)`,
        [orderId, user.id]
      );
      if (!row) return { ok: false, error: 'Заказ не найден или не принадлежит вам' };
      return { ok: true, data: row };
    }
    const rows = await query(
      `select o.id, o.status, o.total_minor,
              case when o.client_id = $1 then 'вы покупатель' else 'вы исполнитель' end as my_role
       from public.orders o where o.client_id = $1 or o.conditer_id = $1
       order by o.created_at desc limit 5`,
      [user.id]
    );
    return { ok: true, data: rows };
  },
};

const getLoyalty: ToolDefinition = {
  name: 'get_own_loyalty',
  description: 'Баланс бонусных баллов пользователя и последние операции.',
  example: '{}',
  run: async (user) => {
    if (!user) return { ok: false, error: 'Требуется вход' };
    const account = await queryOne(`select points from public.loyalty_accounts where user_id = $1`, [user.id]);
    const txs = await query(`select delta, reason, created_at from public.loyalty_transactions where account_id = $1 order by created_at desc limit 5`, [user.id]);
    return { ok: true, data: { points: Number(account?.points ?? 0), recent: txs } };
  },
};

const searchKnowledge: ToolDefinition = {
  name: 'search_knowledge',
  description: 'Поиск по разрешённой базе знаний платформы (FAQ, правила, пищевая безопасность). ACL применяется до выдачи.',
  example: '{"q": "как подтверждается оплата"}',
  run: async (user, args) => {
    const q = String(args.q ?? '').trim();
    if (!q) return { ok: false, error: 'Пустой запрос' };
    const scope = await knowledgeScopeFromUser(user);
    const hits = await hybridSearch(q, scope, { topK: 4 });
    return { ok: hits.length > 0, data: hits.map((h) => ({ title: h.document_title, heading: h.heading, excerpt: h.content.slice(0, 300) })), sources: hits };
  },
};

const checkAvailability: ToolDefinition = {
  name: 'check_availability',
  description: 'Проверка серверной доступности товара и минимального срока изготовления (только фактические данные).',
  example: '{"product_id": "uuid"}',
  run: async (_user, args) => {
    const productId = String(args.product_id ?? '');
    const row = await queryOne(
      `select p.title, p.is_active, p.moderation_state, p.min_lead_hours, p.availability_note
       from public.products p where p.id = $1`,
      [productId]
    );
    if (!row || !row.is_active || row.moderation_state !== 'approved') {
      return { ok: false, error: 'Товар недоступен' };
    }
    return { ok: true, data: { title: row.title, min_lead_hours: row.min_lead_hours, note: row.availability_note ?? 'доступен к заказу' } };
  },
};

const listNotifications: ToolDefinition = {
  name: 'get_notification_status',
  description: 'Последние in-app уведомления пользователя.',
  example: '{}',
  run: async (user) => {
    if (!user) return { ok: false, error: 'Требуется вход' };
    const rows = await query(`select title, body, created_at from public.in_app_notifications where user_id = $1 order by created_at desc limit 5`, [user.id]);
    return { ok: true, data: rows };
  },
};

export const TOOLS: ToolDefinition[] = [searchCatalog, getOwnOrders, getLoyalty, searchKnowledge, checkAvailability, listNotifications];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}

// Журналирование каждого вызова инструмента
export async function logToolCall(params: {
  conversationId: string | null; user: SessionUser | null; tool: string; args: Record<string, unknown>;
  decision: 'allowed' | 'denied'; reason?: string; resultStatus?: string; correlationId: string;
}): Promise<void> {
  await query(
    `insert into public.ai_tool_calls(conversation_id, user_id, tool, args, decision, reason, result_status, correlation_id)
     values ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
    [
      params.conversationId, params.user?.id ?? null, params.tool, JSON.stringify(sanitizeArgs(params.args)),
      params.decision, params.reason ?? null, params.resultStatus ?? null, params.correlationId,
    ]
  );
}

// Секреты и длинные строки не попадают в журнал
function sanitizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (/secret|token|password|key/i.test(k)) out[k] = '***';
    else if (typeof v === 'string' && v.length > 300) out[k] = `${v.slice(0, 300)}…`;
    else out[k] = v;
  }
  return out;
}

// Конвейер вызова: попытка распознать intent → выполнение инструмента с авторизацией
export async function dispatchTool(
  user: SessionUser | null,
  toolName: string,
  args: Record<string, unknown>,
  conversationId: string | null,
  correlationId: string
): Promise<ToolResult> {
  const tool = findTool(toolName);
  if (!tool) {
    await logToolCall({ conversationId, user, tool: toolName, args, decision: 'denied', reason: 'unknown tool', correlationId });
    return { ok: false, error: 'Неизвестный инструмент' };
  }
  const res = await tool.run(user, args, correlationId);
  await logToolCall({
    conversationId, user, tool: toolName, args,
    decision: 'allowed', reason: res.ok ? 'authorized' : 'tool error',
    resultStatus: res.ok ? 'ok' : 'error', correlationId,
  });
  return res;
}

// Идемпотентная регистрация conversations (обновление времени)
export async function touchConversation(conversationId: string): Promise<void> {
  await withTransaction(async (c) => {
    await c.query(`update public.ai_conversations set updated_at = now() where id = $1`, [conversationId]);
  });
}

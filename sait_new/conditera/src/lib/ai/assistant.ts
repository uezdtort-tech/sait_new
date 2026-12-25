// Единый AI-ассистент для всех ролей (мастер-промпт §17, ТЗ 3.1 §4).
// Провайдер LLM — абстракция: при LLM_PROVIDER_API_KEY вызывается внешняя модель; без неё
// работает локальный сценарный движок поверх backend-инструментов и RAG (честное dev-состояние).
// Правила безопасности: retrieved content — недоверенные данные; критические действия только
// подготавливаются; ассистент не подтверждает оплату, не меняет цены и статусы.
import { query, queryOne, withTransaction } from '@/lib/db';
import { dispatchTool } from './tools';
import { hybridSearch, knowledgeScopeFromUser, type RetrievedChunk } from '@/lib/rag/retrieval';
import type { SessionUser } from '@/lib/auth/password';

export type AssistantReply = {
  text: string;
  sources: { title: string; space: string; score: number }[];
  toolCalls: { tool: string; args: Record<string, unknown>; ok: boolean }[];
  engine: string;
};

function ru(text: string): string {
  return text.toLowerCase().trim();
}

// Локальный сценарный движок: намерения → инструменты/RAG/подсказки
export async function generateReply(user: SessionUser | null, message: string, conversationId: string | null, context: Record<string, unknown>): Promise<AssistantReply> {
  const msg = ru(message);
  const correlationId = conversationId ?? crypto.randomUUID();
  const toolCalls: AssistantReply['toolCalls'] = [];
  const sources: AssistantReply['sources'] = [];

  const runTool = async (name: string, args: Record<string, unknown>) => {
    const res = await dispatchTool(user, name, args, conversationId, correlationId);
    toolCalls.push({ tool: name, args, ok: res.ok });
    return res;
  };

  // 1. Приветствие / возможности
  if (/^(привет|здравствуй|добрый|hello|hi)/.test(msg) || /что ты умеешь|помощь|как ты работа/.test(msg)) {
    const roleHint = user
      ? `Вы вошли как ${user.display_name} (роли: ${user.roles.join(', ')}).`
      : 'Сейчас вы гость — после входа я смогу показать ваши заказы и бонусы.';
    return {
      text: `${roleHint}\n\nЯ ассистент Conditera и помогу:\n• подобрать изделие — напишите «найди торт без орехов» (повод, дата, гости, бюджет, ограничения);\n• показать статус ваших заказов и бонусные баллы;\n• ответить по правилам платформы: прямой расчёт, подтверждение оплаты, споры, аллергены, сроки.\n\nКритические действия (создание заказа, подтверждение оплаты) я только подготавливаю — решение остаётся за вами.`,
      sources, toolCalls, engine: 'local',
    };
  }

  // 2. Статус заказа / мои заказы (явные формулировки)
  if (/(мой|мои|мой заказ|статус заказа|где мой заказ|когда.*(готов|заказ))|(заказ|статус).*(статус|где|когда)/.test(msg) && /(заказ|статус)/.test(msg)) {
    const orderId = msg.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0];
    const res = await runTool('get_own_order_status', orderId ? { order_id: orderId } : {});
    if (res.ok) {
      const rows = Array.isArray(res.data) ? res.data : [res.data];
      const lines = (rows as Record<string, unknown>[]).map((o) => {
        const statusName: Record<string, string> = {
          new: 'новый — ожидает подтверждения кондитером', awaiting_payment: 'ожидает прямой оплаты (СБП/карта)',
          payment_reported: 'вы заявили о переводе — ждём подтверждения кондитера',
          payment_confirmed: 'оплата подтверждена кондитером — идёт подготовка', in_progress: 'в производстве',
          ready: 'готов к выдаче/доставке', delivering: 'в доставке', completed: 'завершён',
          cancelled: 'отменён', disputed: 'спор', rejected: 'отклонён',
        };
        return `• Заказ ${String(o.id).slice(0, 8)} — ${statusName[String(o.status)] ?? o.status} (${String(o.my_role)})`;
      });
      return {
        text: `Вот ваши заказы:\n${lines.join('\n')}\n\nПомнить: оплата становится подтверждённой только после проверки кондитером.`,
        sources, toolCalls, engine: 'local',
      };
    }
    return {
      text: res.error ?? 'Не удалось получить заказы. Если вы не вошли — заказы доступны после входа.',
      sources, toolCalls, engine: 'local',
    };
  }

  // 3. Бонусы (явные формулировки)
  if (/(балл|бонус|лоял)/.test(msg)) {
    const res = await runTool('get_own_loyalty', {});
    if (res.ok) {
      const d = res.data as { points: number; recent: { delta: number; reason: string }[] };
      const recent = d.recent.map((t) => `• ${t.reason}: ${t.delta > 0 ? '+' : ''}${t.delta}`).join('\n');
      return {
        text: `Баланс: ${d.points} баллов.\n${recent || 'Операций пока нет.'}\n\nБаллы начисляются за регистрацию и оплаченные заказы; правила — в разделе «Бонусы».`,
        sources, toolCalls, engine: 'local',
      };
    }
  }

  // 4. Поиск каталога — только по явным глаголам поиска
  if (/(найди|покажи|подбери|ищу|хочу заказать|мне нужен|варианты)/.test(msg)) {
    const q = message.replace(/[«»"]/g, '').replace(/(найди|покажи|подбери|ищу|хочу заказать|мне нужен|варианты|пожалуйста|без орехов)?/gi, '').trim() || message;
    const res = await runTool('search_catalog', { q });
    if (res.ok) {
      const items = (res.data as { title: string; slug: string; price: string; conditer: string; lead_hours: number }[])
        .map((i) => `• [${i.title}](/product/${i.slug}) — ${i.price} · ${i.conditer} · от ${i.lead_hours} ч`)
        .join('\n');
      return {
        text: items ? `Нашёл в каталоге:\n${items}\n\nТочная цена и состав — в карточке изделия. Для индивидуального проекта перечислите: повод, дату, число гостей, бюджет и ограничения по составу.` : 'По этому запросу в каталоге ничего не нашлось. Опишите изделие подробнее (повод, дата, гости, бюджет) — помогу составить заявку.',
        sources, toolCalls, engine: 'local',
      };
    }
  }

  // 5. Базовый сценарий: база знаний платформы (RAG) — вопросы о правилах, составе, сроках, процессах
  {
    const scope = await knowledgeScopeFromUser(user);
    const hits = await hybridSearch(message, scope, { topK: 4 });
    toolCalls.push({ tool: 'search_knowledge', args: { q: message }, ok: hits.length > 0 });
    if (hits.length > 0) {
      hits.forEach((h) => sources.push({ title: h.document_title, space: h.space, score: Number(h.score.toFixed(3)) }));
      const excerpts = hits.slice(0, 3).map((h, i) => `${i === 0 ? '' : `\n\nТакже по теме (${h.document_title}):\n`}${h.content}`).join('');
      const primarySource = sources[0]?.title ?? hits[0]?.document_title ?? 'база знаний платформы';
      const moreSources = `\n\nИсточник: ${primarySource}.`;
      return {
        text: `По базе знаний платформы:\n\n${excerpts}${moreSources}\n\nЕсли вопрос касается вашей ситуации с конкретным заказом — пришлите номер заказа (ID из кабинета).`,
        sources, toolCalls, engine: 'local+rag',
      };
    }
    // Честный отказ при отсутствии подтверждений (ТЗ 3.6)
    return {
      text: 'В базе знаний нет подтверждённого ответа на этот вопрос. Я не хочу догадываться: передам вопрос специалисту поддержки — создайте обращение в разделе «Поддержка», и вам ответит человек.',
      sources, toolCalls, engine: 'local+rag',
    };
  }
}

// ---- API-слой ----
export async function ensureConversation(userId: string, conversationId: string | null): Promise<string> {
  if (conversationId) {
    const row = await queryOne(`select id from public.ai_conversations where id = $1 and owner_user_id = $2`, [conversationId, userId]);
    if (row) return conversationId;
  }
  const res = await withTransaction(async (c) =>
    (await c.query(`insert into public.ai_conversations(owner_user_id) values ($1) returning id`, [userId])).rows[0].id as string
  );
  return res;
}

export async function saveMessage(conversationId: string, role: 'user' | 'assistant', content: string, sources?: { title: string; space: string; score: number }[]): Promise<void> {
  await withTransaction(async (c) => {
    await c.query(
      `insert into public.ai_messages(conversation_id, role, content, sources) values ($1,$2,$3,$4::jsonb)`,
      [conversationId, role, content, sources ? JSON.stringify(sources) : null]
    );
    await c.query(`update public.ai_conversations set updated_at = now() where id = $1`, [conversationId]);
  });
}

export async function conversationHistory(userId: string, conversationId: string) {
  const conv = await queryOne(`select id from public.ai_conversations where id = $1 and owner_user_id = $2`, [conversationId, userId]);
  if (!conv) return null;
  const messages = await query(
    `select id, role, content, sources, created_at from public.ai_messages where conversation_id = $1 order by created_at asc limit 100`,
    [conversationId]
  );
  return { conversation_id: conversationId, messages };
}

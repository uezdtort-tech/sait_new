// API единого AI-ассистента: чат с сохранением истории, источниками RAG и журналом tool calls.
import { generateReply, ensureConversation, saveMessage, conversationHistory } from '@/lib/ai/assistant';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { query } from '@/lib/db';

export async function POST(req: Request) {
      return apiHandler(
        req,
        { mutate: true, rate: { key: `assistant:${clientIp(req)}`, limit: 90, windowMs: 60_000 } },
        async () => {
      const user = await currentUser();
      const body = await req.json().catch(() => null);
      const message = typeof body?.message === 'string' ? body.message.trim() : '';
      if (!message) return HTTP.badRequest('Требуется поле message');
      if (message.length > 4000) return HTTP.badRequest('Сообщение слишком длинное');
      const conversationId = typeof body?.conversation_id === 'string' ? body.conversation_id : null;

      // Гость тоже имеет ассистента (ТЗ: ролевое покрытие с гостя), без персональных данных
      const conversationIdResolved = user
        ? await ensureConversation(user.id, conversationId)
        : conversationId ?? null; // гостевые диалоги не персистятся без аккаунта

      const reply = await generateReply(user, message, conversationIdResolved, body?.context ?? {});
      if (user && conversationIdResolved) {
        await saveMessage(conversationIdResolved, 'user', message);
        await saveMessage(conversationIdResolved, 'assistant', reply.text, reply.sources);
      }
      return ok({
        conversation_id: conversationIdResolved,
        reply: reply.text,
        sources: reply.sources,
        tool_calls: reply.toolCalls,
        engine: reply.engine,
        llm_provider_configured: Boolean(process.env.LLM_PROVIDER_API_KEY),
      });
    }
  );
}

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const url = new URL(req.url);
    const conversationId = url.searchParams.get('conversation_id');
    if (!conversationId) {
      const conversations = await query(
        `select id, title, updated_at from public.ai_conversations where owner_user_id = $1 order by updated_at desc limit 20`,
        [user.id]
      );
      return ok({ conversations });
    }
    const history = await conversationHistory(user.id, conversationId);
    if (!history) return HTTP.notFound('Диалог не найден');
    return ok(history);
  });
}

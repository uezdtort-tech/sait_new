// Партнёрский API лояльности: начисление/списание по API-ключу (право partner.api в матрице).
// Идемпотентные транзакции, баланс не уходит в минус (loyalty_apply).
import { createHash } from 'node:crypto';
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, HTTP, ok } from '@/lib/http';

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const authHeader = req.headers.get('authorization') || '';
    const apiKey = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!apiKey) return HTTP.unauthorized('Требуется Authorization: Bearer <partner-api-key>', 'NO_API_KEY');

    const partner = await queryOne<{ id: string; org_name: string; is_active: boolean }>(
      `select id, org_name, is_active from public.partners where api_key_hash = $1`,
      [createHash('sha256').update(apiKey).digest('hex')]
    );
    if (!partner || !partner.is_active) return HTTP.unauthorized('Партнёрский ключ недействителен', 'INVALID_API_KEY');

    const body = await req.json().catch(() => null);
    if (!body || typeof body.user_id !== 'string' || typeof body.delta !== 'number' || body.delta === 0 || typeof body.reason !== 'string' || typeof body.idempotency_key !== 'string') {
      return HTTP.badRequest('Требуются: user_id, delta (≠0), reason, idempotency_key');
    }

    try {
      const result = await withTransaction(async (c) => {
        const res = await c.query<{ points: bigint }>(
          `select public.loyalty_apply($1::uuid, $2::bigint, $3, $4::uuid, null::uuid, $5::text) as points`,
          [body.user_id, body.delta, body.reason, partner.id, body.idempotency_key]
        );
        await c.query(
          `insert into public.audit_log(actor_user_id, action, target_type, target_id, meta)
           values (null, 'loyalty.partner_apply', 'partner', $1, $2::jsonb)`,
          [partner.id, JSON.stringify({ user_id: body.user_id, delta: body.delta, reason: body.reason, idempotency_key: body.idempotency_key })]
        );
        const first = res.rows[0];
        if (!first) throw new Error('LOYALTY_APPLY_NO_RESULT');
        return first;
      });
      return ok({ partner: partner.org_name, new_points: Number(result.points) });
    } catch (e) {
      if ((e as { message?: string }).message === 'LOYALTY_NEGATIVE_BALANCE') {
        return HTTP.conflict('Недостаточно баллов для списания', 'LOYALTY_NEGATIVE_BALANCE');
      }
      throw e;
    }
  });
}

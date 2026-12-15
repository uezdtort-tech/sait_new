// Статус OAuth-провайдеров для UI (какие настроены секретами в этой среде).
import { apiHandler, ok } from '@/lib/http';
import { oauthStatus } from '@/lib/auth/oauth';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => ok({ providers: oauthStatus() }));
}

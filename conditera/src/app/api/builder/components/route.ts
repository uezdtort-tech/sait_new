// Cake Builder API: словарь компонентов конструктора (ТЗ §3.5). Публичное чтение активных позиций.
import { withTransaction } from '@/lib/db';
import { apiHandler, ok } from '@/lib/http';

export type Comp = { id: string; kind: string; slug: string; name: string; description: string | null; price_minor: number; price_unit: string; allergens: string[] };

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const { rows } = await withTransaction(async (c) =>
      c.query<Comp>(
        `select id, kind, slug, name, description, price_minor, price_unit, allergens
         from public.cake_components where is_active = true order by kind, sort`
      )
    );
    const grouped: Record<string, Comp[]> = {};
    for (const r of rows) (grouped[r.kind] ??= []).push(r);
    return ok({ components: grouped });
  });
}

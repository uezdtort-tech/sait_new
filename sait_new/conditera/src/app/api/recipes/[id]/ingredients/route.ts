// Связь рецептуры с единой номенклатурой (ТЗ §4): строки производственной карты,
// нормализованные количества и сопоставление с позициями справочника. Редактирует
// только автор рецептуры (или админ). Неподтверждённые строки остаются unmapped —
// видны кондитеру, платформа ничего не подставляет.
import { query, queryOne, withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok, ApiFailure } from '@/lib/http';
import { isAdminScoped } from '@/lib/rbac';
import { parseIngredientAmount } from '@/lib/production';

type RecipeRow = { id: string; conditer_id: string; title: string; ingredients: { name?: string; amount?: string }[] | null };

async function loadOwnRecipe(id: string, userId: string, admin: boolean): Promise<RecipeRow | null | 'forbidden'> {
  const r = await queryOne<RecipeRow>(
    `select id, conditer_id, title, ingredients from public.recipes where id = $1`,
    [id]
  );
  if (!r) return null;
  if (admin || r.conditer_id === userId) return r;
  return 'forbidden';
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, {}, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const recipe = await loadOwnRecipe(id, user.id, isAdminScoped(user));
    if (recipe === 'forbidden') return HTTP.forbidden('Карту связей редактирует автор рецептуры');
    if (!recipe) return HTTP.notFound('Рецептура не найдена');
    const rows = await query(
      `select m.line_no, m.raw_name, m.raw_amount, m.ingredient_id, i.name as ingredient_name,
              i.base_unit, m.qty::float8 as qty, m.unit, m.is_mappable
       from public.recipe_ingredient_map m
       left join public.ingredients i on i.id = m.ingredient_id
       where m.recipe_id = $1 order by m.line_no`,
      [id]
    );
    // выход партии — только подтверждённое автором значение (может отсутствовать)
    const out = await queryOne<{ output_g: number | null }>(`select output_g from public.recipes where id = $1`, [id]);
    return ok({ recipe_id: id, title: recipe.title, output_g: out?.output_g ?? null, lines: rows });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return apiHandler(req, { mutate: true }, async () => {
    const { id } = await params;
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const recipe = await loadOwnRecipe(id, user.id, isAdminScoped(user));
    if (recipe === 'forbidden') return HTTP.forbidden('Карту связей редактирует автор рецептуры');
    if (!recipe) return HTTP.notFound('Рецептура не найдена');
    const body = (await req.json().catch(() => null)) as {
      output_g?: number | null;
      mappings?: { line_no?: number; ingredient_id?: string | null }[];
    } | null;
    if (!body) return HTTP.badRequest('Некорректное тело запроса');

    const result = await withTransaction(async (c) => {
      // Подтверждение выход партии автором (не придумывается платформой)
      if (body.output_g !== undefined) {
        if (body.output_g == null || String(body.output_g).trim() === '') {
          await c.query(`update public.recipes set output_g = null where id = $1`, [id]);
        } else {
          const g = Math.trunc(Number(body.output_g));
          if (!Number.isFinite(g) || g < 50 || g > 20000) {
            throw new ApiFailure(400, 'BAD_OUTPUT', 'Выход партии: от 50 до 20000 г');
          }
          await c.query(`update public.recipes set output_g = $2 where id = $1`, [id, g]);
        }
      }

      // Пересопоставление строк: ingredient_id или null (снять связь)
      let remapped = 0;
      if (Array.isArray(body.mappings)) {
        for (const m of body.mappings.slice(0, 200)) {
          const lineNo = Math.trunc(Number(m?.line_no));
          if (!Number.isFinite(lineNo) || lineNo < 1) continue;
          const ingId = typeof m?.ingredient_id === 'string' && m.ingredient_id ? m.ingredient_id : null;
          if (ingId) {
            const ing = (await c.query<{ base_unit: string }>(
              `select base_unit from public.ingredients where id = $1 and is_active`, [ingId])).rows[0];
            if (!ing) continue;
            // пересчёт: строка карты уже нормализована к базовой единице при сидировании
            const row = (await c.query<{ raw_name: string; raw_amount: string; qty: number | null; unit: string | null; is_mappable: boolean }>(
              `select raw_name, raw_amount, qty::float8 as qty, unit, is_mappable
               from public.recipe_ingredient_map where recipe_id = $1 and line_no = $2`, [id, lineNo])).rows[0];
            if (!row) continue;
            await c.query(
              `update public.recipe_ingredient_map
               set ingredient_id = $3, is_mappable = ($4::numeric is not null and unit in ('г','мл','шт')), mapped_by = $5, updated_at = now()
               where recipe_id = $1 and line_no = $2`,
              [id, lineNo, ingId, row.qty, user.id]
            );
          } else {
            await c.query(
              `update public.recipe_ingredient_map
               set ingredient_id = null, is_mappable = false, mapped_by = $3, updated_at = now()
               where recipe_id = $1 and line_no = $2`,
              [id, lineNo, user.id]
            );
          }
          remapped++;
        }
      }

      // Пересборка: если карта связей пуста (например, новая рецептура) — создаём из ingredients
      const cnt = (await c.query<{ n: number }>(
        `select count(*)::int as n from public.recipe_ingredient_map where recipe_id = $1`, [id])).rows[0]?.n ?? 0;
      let generated = 0;
      if (cnt === 0 && Array.isArray(recipe.ingredients)) {
        const lines = (recipe.ingredients as { name?: string; amount?: string }[]).filter((x): x is { name: string; amount?: string } => Boolean(x?.name?.trim()));
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          if (!line?.name) continue;
          const parsed = parseIngredientAmount(String(line.amount ?? ''));
          await c.query(
            `insert into public.recipe_ingredient_map(recipe_id, line_no, raw_name, raw_amount, ingredient_id, qty, unit, is_mappable)
             values ($1,$2,$3,$4,
               (select id from public.ingredients where name_lower = lower(btrim($3)) and scope = 'global' limit 1),
               $5, $6, false)
             on conflict (recipe_id, line_no) do nothing`,
            [id, i + 1, String(line.name).trim().slice(0, 300), String(line.amount ?? '').slice(0, 300),
             parsed.qty, parsed.unit]
          );
          // mappable ставится отдельно (нужен совпадающий base_unit)
          await c.query(
            `update public.recipe_ingredient_map m
             set is_mappable = (m.ingredient_id is not null and m.qty is not null and m.unit = i.base_unit)
             from public.ingredients i
             where m.recipe_id = $1 and m.line_no = $2 and i.id = m.ingredient_id`,
            [id, i + 1]
          );
          generated++;
        }
      }
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'recipe.map_update','recipe',$2,$3::jsonb)`,
        [user.id, id, JSON.stringify({ remapped, generated })]);
      return { remapped, generated };
    });
    return ok({ ...result, message: 'Карта связей обновлена' });
  });
}

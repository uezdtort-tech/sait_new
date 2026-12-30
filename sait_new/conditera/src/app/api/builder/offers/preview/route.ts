// Предварительный расчёт технологической карты предложения (без сохранения).
// Кондитер видит ингредиенты, этапы, аллергены и предупреждения о нехватке данных
// ДО отправки предложения — расчёт выполняет сервер по производственным картам.
import { query, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { buildOfferTech, TECH_LIMITS, type RecipeRow, type OfferTech } from '@/lib/production';

export async function POST(req: Request) {
  return apiHandler(req, { mutate: false }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!user.permissions.includes('builder.offer')) return HTTP.forbidden('Расчёт доступен исполнителям');

    const body = (await req.json().catch(() => null)) as {
      recipes?: { recipe_id?: string; output_g?: number; target_g?: number }[];
      final_weight_g?: number;
      project_id?: string;
    } | null;
    if (!body || !Array.isArray(body.recipes)) return HTTP.badRequest('recipes: ожидается массив привязок рецептур');
    if (body.recipes.length > TECH_LIMITS.maxRecipes) {
      return HTTP.badRequest(`Не более ${TECH_LIMITS.maxRecipes} рецептур в одном предложении`, 'TOO_MANY_RECIPES');
    }

    const bindings: { recipe_id: string; output_g: number; target_g: number }[] = [];
    for (const b of body.recipes) {
      const item = (b ?? {}) as { recipe_id?: string; output_g?: number; target_g?: number };
      if (typeof item.recipe_id !== 'string' || !item.recipe_id) return HTTP.badRequest('Каждая привязка требует recipe_id');
      const output = Number(item.output_g);
      const target = Number(item.target_g);
      if (!Number.isFinite(output) || output < TECH_LIMITS.minOutputG || output > TECH_LIMITS.maxOutputG) {
        return HTTP.badRequest(`Выход партии рецептуры: от ${TECH_LIMITS.minOutputG} до ${TECH_LIMITS.maxOutputG} г`);
      }
      if (!Number.isFinite(target) || target < TECH_LIMITS.minTargetG || target > TECH_LIMITS.maxTargetG) {
        return HTTP.badRequest(`Масса заготовки рецептуры: от ${TECH_LIMITS.minTargetG} до ${TECH_LIMITS.maxTargetG} г`);
      }
      if (bindings.some((x) => x.recipe_id === item.recipe_id)) return HTTP.badRequest('Одна рецептура не может быть привязана дважды');
      bindings.push({ recipe_id: item.recipe_id, output_g: Math.round(output), target_g: Math.round(target) });
    }
    let finalWeightG: number | null = null;
    if (body.final_weight_g != null && String(body.final_weight_g).trim() !== '') {
      const w = Number(body.final_weight_g);
      if (!Number.isFinite(w) || w < 100 || w > 50000) return HTTP.badRequest('Вес изделия: от 100 до 50000 г');
      finalWeightG = Math.round(w);
    }

    // Аллергены компонентов проекта (если указан) — тот же источник, что и при отправке
    let componentAllergens: string[] = [];
    if (body.project_id) {
      const projRow = await queryOne<{ base_id: string | null; filling_id: string | null; soaking_id: string | null; coating_id: string | null; decorations: { component_id?: string }[] | null }>(
        `select base_id, filling_id, soaking_id, coating_id, decorations from public.cake_projects where id = $1`,
        [body.project_id]
      );
      const componentIds = [projRow?.base_id, projRow?.filling_id, projRow?.soaking_id, projRow?.coating_id,
        ...(projRow?.decorations ?? []).map((d) => d.component_id)].filter((x): x is string => !!x);
      if (componentIds.length > 0) {
        const allergenRows = await query<{ allergens: string[] }>(
          `select allergens from public.cake_components where id = any($1::uuid[])`, [componentIds]
        );
        componentAllergens = [...new Set(allergenRows.flatMap((r) => r.allergens ?? []))];
      }
    }

    const ids = bindings.map((b) => b.recipe_id);
    const recipeRows = await query<RecipeRow>(
      `select r.id, r.title, r.ingredients, r.steps, r.allergens
       from public.recipes r
       where r.id = any($1::uuid[])
         and r.moderation_state = 'approved'
         and ( r.is_public = true
            or r.conditer_id = $2
            or exists (select 1 from public.recipe_purchases rp where rp.recipe_id = r.id and rp.buyer_id = $2) )`,
      [ids, user.id]
    );
    const found = new Set(recipeRows.map((r) => r.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length > 0) {
      return HTTP.forbidden('Закрытые или несуществующие рецептуры нельзя привязывать к предложению', 'RECIPE_ACCESS_DENIED');
    }
    const built = buildOfferTech({ bindings, recipes: recipeRows, componentAllergens, finalWeightG });
    if (built.errors.length > 0) {
      return HTTP.badRequest(built.errors.join('; '), 'TECH_CALC_FAILED', { errors: built.errors });
    }
    const tech: OfferTech = built.tech;
    return ok({ tech });
  });
}

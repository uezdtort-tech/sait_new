// Каталог кондитера: создание карточки (moderation_state=pending), пауза, архив.
// can('catalog.create') — единая точка проверки.
import { withTransaction } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { orgCan } from '@/lib/org-access';

// Аллергены/сахарозаменители — опциональные списки (кондитер указывает по готовности).
function cleanStringArray(v: unknown, maxItems = 15, maxLen = 60): string[] {
  if (!Array.isArray(v)) return [];
  const items = v
    .filter((x): x is string => typeof x === 'string')
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, maxItems);
  return [...new Set(items.map((s) => s.slice(0, maxLen)))];
}

// Фото карточки: максимум 6, главное — первое. Разрешаем только свои загрузки и статику платформы.
function cleanPhotos(v: unknown): { url: string; kind: string; alt: string }[] {
  if (!Array.isArray(v)) return [];
  const out: { url: string; kind: string; alt: string }[] = [];
  for (const p of v.slice(0, 10)) {
    const raw = typeof p === 'string' ? p : typeof (p as { url?: unknown })?.url === 'string' ? ((p as { url: string }).url) : '';
    const alt = typeof (p as { alt?: unknown })?.alt === 'string' ? ((p as { alt: string }).alt) : '';
    if (!raw || (!raw.startsWith('/api/media/') && !raw.startsWith('/products/') && !/^https?:\/\//.test(raw))) continue;
    out.push({ url: raw.slice(0, 500), kind: 'real', alt: alt.slice(0, 120) });
  }
  return out;
}

// Дополнительные опции услуги: [{name, price_minor, note?}] — до 10 позиций, цена в копейках.
export function cleanServiceOptions(v: unknown): { name: string; price_minor: number; note: string }[] {
  if (!Array.isArray(v)) return [];
  const out: { name: string; price_minor: number; note: string }[] = [];
  for (const o of v.slice(0, 10)) {
    const rec = o as { name?: unknown; price_minor?: unknown; note?: unknown };
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    const price = Math.round(Number(rec.price_minor));
    if (!name || !Number.isFinite(price) || price <= 0 || price > 2 ** 53) continue;
    out.push({ name: name.slice(0, 80), price_minor: price, note: typeof rec.note === 'string' ? rec.note.trim().slice(0, 200) : '' });
  }
  return out;
}

function cleanText(v: unknown, maxLen: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, maxLen) : null;
}
import { can, logAudit } from '@/lib/rbac';

export async function GET(req: Request) {
  return apiHandler(req, {}, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const { rows } = await withTransaction(async (c) =>
      c.query(`select id, slug, title, price_minor, is_active, moderation_state, min_lead_hours, photos, description, weight_g from public.products where conditer_id = $1 order by created_at desc`, [user.id])
    );
    return ok({ products: rows });
  });
}

export async function POST(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    if (!can(user, 'catalog.create')) return HTTP.forbidden('Нет права создания карточек каталога');

    const body = await req.json().catch(() => null);
    if (!body || typeof body.title !== 'string' || !body.title.trim()) return HTTP.badRequest('Требуется название');
    const priceMinor = Math.round(Number(body.price_minor));
    if (!Number.isFinite(priceMinor) || priceMinor < 0) return HTTP.badRequest('Цена указана в копейках и должна быть ≥ 0');
    const categoryId = typeof body.category_id === 'string' ? body.category_id : null;
    if (!categoryId) return HTTP.badRequest('Выберите категорию');

    // Slug — латиницей (транслит), чтобы ссылки на карточку были URL-дружелюбными.
    const TRANSLIT: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    const translit = (s: string) => s.replace(/[а-яё]/g, (ch) => TRANSLIT[ch] ?? ch);
    const slug = `${translit(body.title.toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'product'}-${Date.now().toString(36)}`;
    const photos = cleanPhotos(body.photos);
    if (photos.length === 0) photos.push({ url: '/products/bento-malenkiy.svg', kind: 'illustration', alt: body.title.trim() });
    const allergens = cleanStringArray(body.allergens);
    const sugarSubstitutes = cleanStringArray(body.sugar_substitutes);
    const kind = body.kind === 'service' ? 'service' : 'good';
    const priceNote = cleanText(body.price_note, 400);
    const serviceOptions = kind === 'service' ? cleanServiceOptions(body.service_options) : [];
    const serviceTerms = cleanText(body.service_terms, 1000);
    const availabilityNote = cleanText(body.availability_note, 300);
    // §2: товар может создаваться от организации (org_id) — заказы на такой товар получают
    // org_id автоматически. Проверка членства серверная: произвольный org_id отвергается.
    const bodyOrgId = typeof body.org_id === 'string' && body.org_id.trim() ? body.org_id.trim() : null;
    const productOrgId = bodyOrgId && (await orgCan(bodyOrgId, user.id, 'orders_act')) ? bodyOrgId : null;
    if (bodyOrgId && !productOrgId) {
      return HTTP.forbidden('Создавать товары организации могут её участники с операционными полномочиями', 'NO_ORG_CAPABILITY');
    }
    const id = await withTransaction(async (c) => {
      const res = await c.query<{ id: string }>(
        `insert into public.products(id, conditer_id, org_id, category_id, title, slug, description, price_minor, weight_g, photos, allergens, sugar_substitutes, is_active, moderation_state, min_lead_hours, kind, price_note, service_options, service_terms, availability_note)
         values (gen_random_uuid(), $1, $17, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, false, 'pending', $11, $12, $13, $14::jsonb, $15, $16) returning id`,
        [
          user.id, categoryId, body.title.trim(), slug,
          typeof body.description === 'string' ? body.description.trim() : '',
          priceMinor, Number.isFinite(Number(body.weight_g)) ? Math.round(Number(body.weight_g)) : null,
          JSON.stringify(photos), allergens, sugarSubstitutes,
          Number.isFinite(Number(body.min_lead_hours)) ? Math.max(1, Math.round(Number(body.min_lead_hours))) : 48,
          kind, priceNote, JSON.stringify(serviceOptions), serviceTerms, availabilityNote,
          productOrgId,
        ]
      );
      const pid = res.rows[0]?.id;
      if (!pid) throw new Error('PRODUCT_INSERT_NO_RESULT');
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id) values ($1,'catalog.create','product',$2)`, [user.id, pid]);
      await c.query(
        `insert into public.outbox_events(event_type, payload) values ('catalog.product_created', $1::jsonb)`,
        [JSON.stringify({ product_id: pid, conditer_id: user.id, title: body.title.trim() })]
      );
      return pid;
    });

    return ok({ product_id: id, message: 'Карточка создана и отправлена на модерацию. После одобрения включите её.' }, { status: 201 });
  });
}

export async function PATCH(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    if (!body || typeof body.product_id !== 'string' || !body.action) return HTTP.badRequest('Требуются product_id и action');

    // Редактирование карточки: контент, цена, срок, фото, опции и условия услуги.
    if (body.action === 'update') {
      if (!can(user, 'catalog.create')) return HTTP.forbidden('Нет права редактирования своих карточек');
      const priceMinor = body.price_minor != null ? Math.round(Number(body.price_minor)) : null;
      if (priceMinor != null && (!Number.isFinite(priceMinor) || priceMinor < 0)) return HTTP.badRequest('Цена — неотрицательное число копеек');
      const leadHours = body.min_lead_hours != null ? Math.max(1, Math.round(Number(body.min_lead_hours))) : null;
      if (body.min_lead_hours != null && (!Number.isFinite(leadHours) || (leadHours ?? 0) < 1)) return HTTP.badRequest('Минимальный срок: целое число часов от 1');
      const kind = body.kind === 'service' ? 'service' : body.kind === 'good' ? 'good' : null;
      const photos = body.photos != null ? cleanPhotos(body.photos) : null;
      if (photos != null && photos.length === 0) return HTTP.badRequest('Хотя бы одно фото должно остаться на карточке');
      const sets: string[] = ['updated_at = now()'];
      const args: unknown[] = [];
      const add = (col: string, val: unknown, cast = '') => { args.push(val); sets.push(`${col} = $${args.length}${cast}`); };
      if (typeof body.title === 'string' && body.title.trim()) add('title', body.title.trim().slice(0, 200));
      if (typeof body.description === 'string') add('description', body.description.trim().slice(0, 4000));
      if (priceMinor != null) add('price_minor', priceMinor);
      if (body.weight_g != null) add('weight_g', Number.isFinite(Number(body.weight_g)) ? Math.round(Number(body.weight_g)) : null);
      if (leadHours != null) add('min_lead_hours', leadHours);
      if (typeof body.category_id === 'string' && body.category_id) add('category_id', body.category_id);
      if (photos) add('photos', JSON.stringify(photos), '::jsonb');
      if (body.allergens != null) add('allergens', cleanStringArray(body.allergens));
      if (body.sugar_substitutes != null) add('sugar_substitutes', cleanStringArray(body.sugar_substitutes));
      if (kind) add('kind', kind);
      if (body.price_note !== undefined) add('price_note', cleanText(body.price_note, 400));
      if (body.service_options !== undefined) {
        const opts = cleanServiceOptions(body.service_options);
        add('service_options', JSON.stringify(opts), '::jsonb');
      }
      if (body.service_terms !== undefined) add('service_terms', cleanText(body.service_terms, 1000));
      if (body.availability_note !== undefined) add('availability_note', cleanText(body.availability_note, 300));
      if (sets.length === 1) return HTTP.badRequest('Нет полей для обновления');
      args.push(body.product_id, user.id);
      await withTransaction(async (c) => {
        const upd = await c.query(
          `update public.products set ${sets.join(', ')} where id = $${args.length - 1} and conditer_id = $${args.length}`,
          args
        );
        if ((upd.rowCount ?? 0) === 0) throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' });
        await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,'catalog.update','product',$2,$3::jsonb)`,
          [user.id, body.product_id, JSON.stringify({ fields: sets.filter((s) => s !== 'updated_at = now()').map((s) => s.split(' = ')[0]) })]);
      });
      return ok({ message: 'Карточка обновлена' });
    }

    const allowed = new Set(['pause', 'activate', 'archive']);
    if (!allowed.has(body.action)) return HTTP.badRequest('Допустимые действия: update, pause, activate, archive');
    if (body.action === 'activate') {
      if (!can(user, 'catalog.publish')) return HTTP.forbidden('Включение карточки требует права catalog.publish (модерация/владелец)');
    } else if (!can(user, 'catalog.pause')) {
      return HTTP.forbidden('Нет права управления своими карточками');
    }

    await withTransaction(async (c) => {
      if (body.action === 'pause') {
        await c.query(`update public.products set is_active = false, updated_at = now() where id = $1 and conditer_id = $2`, [body.product_id, user.id]);
      } else if (body.action === 'activate') {
        const r = await c.query<{ moderation_state: string }>(`select moderation_state from public.products where id = $1 and conditer_id = $2 for update`, [body.product_id, user.id]);
        if (r.rowCount === 0 || !r.rows[0]) throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' });
        if (r.rows[0].moderation_state !== 'approved') throw Object.assign(new Error('NOT_APPROVED'), { code: 'NOT_APPROVED' });
        await c.query(`update public.products set is_active = true, updated_at = now() where id = $1 and conditer_id = $2`, [body.product_id, user.id]);
      } else {
        await c.query(`update public.products set is_active = false, moderation_state = 'draft', updated_at = now() where id = $1 and conditer_id = $2`, [body.product_id, user.id]);
      }
      await c.query(`insert into public.audit_log(actor_user_id, action, target_type, target_id, meta) values ($1,$2,'product',$3,$4::jsonb)`, [user.id, `catalog.${body.action}`, body.product_id, JSON.stringify(body)]);
    });

    return ok({ message: 'Карточка обновлена' });
  });
}

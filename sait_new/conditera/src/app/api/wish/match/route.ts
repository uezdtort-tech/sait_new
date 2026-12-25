// Панель желания (основополагающий принцип §1–§3): покупатель описывает потребность
// своими словами, система сама определяет намерение и подбирает варианты.
// Подбор детерминированный (лексика + каталог БД) — без LLM-фантазий: покупатель видит
// только реальные карточки и реальные услуги. Итоговое решение остаётся за человеком.
// Данные сохраняются в wishes (история желаний) для авторизованных пользователей.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, clientIp, currentUser, HTTP, ok, rateLimit } from '@/lib/http';
import { parseAmountToMinorRub } from '@/lib/money';

type WishInput = {
  text?: string;
  budget_rub?: string | number;
  event_date?: string;
  city?: string;
  ref_urls?: string[];
  answer?: string; // ответ на уточняющий вопрос — присоединяется к описанию
};

type Item = { id: string; slug: string; title: string; price_minor: number; photo: string; conditer_name: string; city: string | null; kind: 'good' | 'service'; over_budget: boolean };

// Реальная календарная дата (отбрасывает 2026-02-31 и подобное — до попадания в PostgreSQL)
function isValidCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

// Стоп-слова русского бытового текста — не участвуют в подборе
const STOP = new Set(['хочу', 'нужен', 'нужна', 'нужно', 'хотел', 'хотела', 'бы', 'для', 'чтобы', 'пожалуйста', 'сделайте', 'заказать', 'заказ', 'очень', 'можно', 'сколько', 'стоит', 'цена', 'примерно', 'около', 'примерно', 'что-то', 'какое', 'какая', 'какой', 'этот', 'эта', 'мне', 'нас', 'наш', 'наша', 'будет', 'есть', 'было', 'чтобы', 'когда', 'где', 'бюджет', 'рубл', 'тысяч', 'штук', 'штуки', 'шт', 'человек', 'гостей', 'гостя', 'деньги', 'оплата', 'карточкой', 'картой', 'наличными']);

// Токенизация + обрезка окончаний: «капкейки»→«капкей», «пряников»→«пряник»
function patternsFrom(text: string): string[] {
  const words = text
    .toLowerCase()
    .replace(/[^a-zа-яё0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d+$/.test(w));
  const set = new Set<string>();
  for (const w of words) {
    set.add(w.length > 6 ? w.slice(0, Math.max(4, w.length - 2)) : w);
  }
  return [...set].slice(0, 10);
}

async function findItems(kind: 'good' | 'service', patterns: string[], budgetMinor: number | null, city: string | null, limit = 4): Promise<Item[]> {
  if (patterns.length === 0) return [];
  const args: unknown[] = [kind];
  const scoreParts: string[] = [];
  const whereParts: string[] = [];
  for (const pat of patterns.slice(0, 8)) {
    args.push(`%${pat}%`);
    const i = args.length;
    scoreParts.push(`(case when p.title ilike $${i} then 3 when p.description ilike $${i} then 2 when c.title ilike $${i} then 2 else 0 end)`);
    whereParts.push(`(p.title ilike $${i} or p.description ilike $${i} or c.title ilike $${i})`);
  }
  let cityArg = -1;
  if (city) {
    args.push(`%${city}%`);
    cityArg = args.length;
  }
  // Дороже бюджета идут после подходящих, но не исключаются: покупатель видит их отдельно (ТЗ §6.5)
  const overSel = budgetMinor ? `, (p.price_minor > ${Math.round(budgetMinor)}) as over_budget` : ', false as over_budget';
  const budgetPart = budgetMinor
    ? `, (p.price_minor > ${Math.round(budgetMinor)}) asc, abs(p.price_minor - ${Math.round(budgetMinor)})`
    : '';
  const sql = `
    select p.id, p.slug, p.title, p.price_minor, coalesce(p.photos->0->>'url', '/products/bento-malenkiy.svg') as photo,
           p.kind, pr.display_name as conditer_name, pr.city${overSel},
           (${scoreParts.join(' + ')}) as score
    from public.products p
    join public.profiles pr on pr.id = p.conditer_id
    join public.categories c on c.id = p.category_id
    where p.is_active = true and p.moderation_state = 'approved' and p.kind = $1
      and (${whereParts.join(' or ')})
      ${cityArg > 0 ? `and pr.city ilike $${cityArg}` : ''}
    order by score desc${budgetPart}, p.created_at desc
    limit ${limit}`;
  const { rows } = await withTransaction(async (c) => c.query<Item & { score: number }>(sql, args));
  return rows.map(({ score: _score, ...item }) => ({ ...item, price_minor: Number(item.price_minor), over_budget: Boolean(item.over_budget) }));
}

export async function POST(req: Request) {
  return apiHandler(
    req,
    { mutate: true, rate: { key: `wish-match:${clientIp(req)}`, limit: 30, windowMs: 60_000 } },
    async () => {
      const user = await currentUser().catch(() => null);
      const body = (await req.json().catch(() => null)) as WishInput | null;
      const text = (body?.text ?? '').trim();
      if (text.length < 10) return HTTP.badRequest('Опишите желание — хотя бы пара слов о том, что хотите получить');
      if (text.length > 2000) return HTTP.badRequest('Описание слишком длинное (до 2000 символов)');

      let budgetMinor: number | null = null;
      if (body?.budget_rub != null && String(body.budget_rub).trim() !== '') {
        budgetMinor = parseAmountToMinorRub(body.budget_rub);
        if (budgetMinor == null || budgetMinor <= 0 || budgetMinor > 100_000_000_00) return HTTP.badRequest('Бюджет: некорректная сумма');
      }
      const eventDate = body?.event_date && isValidCalendarDate(body.event_date) ? body.event_date : null;
      if (body?.event_date && eventDate == null) return HTTP.badRequest('Дата события: укажите реальную календарную дату');
      const city = body?.city?.trim().slice(0, 80) || null;
      const refUrls = Array.isArray(body?.ref_urls) ? body.ref_urls.filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, 3) : [];
      const fullText = (text + (body?.answer?.trim() ? `\n${body.answer.trim()}` : '')).slice(0, 2200);

      const patterns = patternsFrom(fullText);

      // Мягкий фильтр по городу: сначала «свой» город, при пустоте — вся платформа
      let [products, services] = await Promise.all([
        findItems('good', patterns, budgetMinor, city),
        findItems('service', patterns, budgetMinor, city),
      ]);
      let otherCity = false;
      if ((products.length === 0 && services.length === 0) && city) {
        [products, services] = await Promise.all([
          findItems('good', patterns, budgetMinor, null),
          findItems('service', patterns, budgetMinor, null),
        ]);
        otherCity = products.length > 0 || services.length > 0;
      }

      // Намерение и понятное объяснение (правила, не LLM — покупатель видит только реальные варианты)
      const intent = products.length > 0 && services.length > 0 ? 'mixed' : products.length > 0 ? 'products' : services.length > 0 ? 'services' : 'custom';
      const detailsHint = /(день рожден|свадьб|корпоратив|юбилей|дет|праздник|декабр|марта|июн|сентябр|\d{1,2}[./-]\d{1,2})/i.test(fullText) || eventDate != null || budgetMinor != null;
      const clarify = detailsHint ? null : 'Уточните, пожалуйста: по какому поводу и на какую дату нужен результат? Так подбор будет точнее.';

      // Честный разбор бюджета (ТЗ §6.5): в бюджете / дороже — отдельные счётчики, без подмены результата
      const inBudget = [...products, ...services].filter((p) => !p.over_budget).length;
      const overBudget = [...products, ...services].filter((p) => p.over_budget).length;
      const budgetNote = budgetMinor
        ? inBudget > 0
          ? overBudget > 0
            ? ` В вашем бюджете ${inBudget} вариант(а) — они показаны первыми; ещё ${overBudget} дороже бюджета, отмечены отдельно.`
            : ` Все найденные варианты соответствуют бюджету.`
          : ` Вариантов в указанном бюджете не нашлось — показаны ближайшие по смыслу; итоговую цену на индивидуальный заказ кондитер назовёт при согласовании.`
        : '';
      // Дата — пожелание для согласования (ТЗ §6.6), не гарантия слота
      const dateNote = eventDate
        ? ` Дата ${new Date(`${eventDate}T00:00:00Z`).toLocaleDateString('ru-RU')} передана исполнителям как пожелание: возможность выполнить к этому сроку кондитер подтверждает при согласовании — свободные слоты платформа не проверяет.`
        : '';

      const summaryByIntent: Record<string, string> = {
        mixed: `Понял вашу задачу. В каталоге есть и готовые изделия, и подходящие услуги кондитеров. Выберите вариант ниже — дальше оформление и согласование пройдут в кабинете: цена и срок фиксируются с исполнителем до оплаты.`,
        products: `По вашему описанию подходят готовые изделия каталога. Цена фиксированная, кондитер подтвердит срок при оформлении — выберите вариант.`,
        services: `Ваша задача — работа кондитера как исполнителя. Отправьте заявку на подходящую услугу: кондитер предложит окончательную цену и срок, вы подтвердите условия до оплаты.`,
        custom: `В каталоге нет готового под это описание. Опишите индивидуальный заказ — заявку увидят кондитеры, и вы получите предложения с ценой и сроком, из которых выберете лучший.`,
      };
      let summary = summaryByIntent[intent]! + budgetNote + dateNote;
      if (otherCity) summary += ` В городе «${city}» пока нет подходящих — показываю варианты других городов платформы.`;

      // История желаний: только для авторизованных (гость не персистится)
      const matched = { intent, products: products.map((p) => p.slug), services: services.map((s) => s.slug) };
      let wishId: string | null = null;
      if (user) {
        wishId = await withTransaction(async (c) => {
          const res = await c.query<{ id: string }>(
            `insert into public.wishes(user_id, text, budget_minor, event_date, city, intent, matched, refs, clarify_q, clarify_a, result)
             values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11::jsonb) returning id`,
            [
              user.id, fullText.slice(0, 2000), budgetMinor, eventDate, city, intent, JSON.stringify(matched),
              JSON.stringify(refUrls), clarify ?? null, body?.answer?.trim()?.slice(0, 500) ?? null,
              JSON.stringify({ summary, intent, products: products.map((p) => ({ slug: p.slug, over_budget: p.over_budget })), services: services.map((s) => ({ slug: s.slug, over_budget: s.over_budget })) }),
            ]
          );
          return res.rows[0]?.id ?? null;
        });
      }

      return ok({ wish_id: wishId, intent, summary, clarify, products, services, suggest_builder: true });
    }
  );
}

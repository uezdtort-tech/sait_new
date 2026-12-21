#!/usr/bin/env python3
# Дополнение при повторной реконструкции: честный бюджет/дата/история в match/route.ts + ?from= в wish/page.tsx
import subprocess
from pathlib import Path

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []

def patch(relpath, old, new):
    p = ROOT / relpath
    s = p.read_text(encoding='utf-8')
    assert old in s, f'ANCHOR NOT FOUND in {relpath}'
    assert s.count(old) == 1, f'ANCHOR NOT UNIQUE in {relpath}'
    p.write_text(s.replace(old, new), encoding='utf-8')
    PATCHED.append(relpath)

# ---------- match/route.ts ----------
patch('src/app/api/wish/match/route.ts',
"type Item = { id: string; slug: string; title: string; price_minor: number; photo: string; conditer_name: string; city: string | null; kind: 'good' | 'service' };",
"type Item = { id: string; slug: string; title: string; price_minor: number; photo: string; conditer_name: string; city: string | null; kind: 'good' | 'service'; over_budget: boolean };\n\n// Реальная календарная дата (отбрасывает 2026-02-31 и подобное — до попадания в PostgreSQL)\nfunction isValidCalendarDate(s: string): boolean {\n  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(s)) return false;\n  const d = new Date(`${s}T00:00:00Z`);\n  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;\n}")

patch('src/app/api/wish/match/route.ts',
"async function findItems(kind: 'good' | 'service', patterns: string[], budgetMinor: number | null, city: string | null): Promise<Item[]> {",
"async function findItems(kind: 'good' | 'service', patterns: string[], budgetMinor: number | null, city: string | null, limit = 4): Promise<Item[]> {")

patch('src/app/api/wish/match/route.ts',
"  const budgetPart = budgetMinor ? `, abs(p.price_minor - ${Math.round(budgetMinor)})` : '';",
"""  // Дороже бюджета идут после подходящих, но не исключаются: покупатель видит их отдельно (ТЗ §6.5)
  const overSel = budgetMinor ? `, (p.price_minor > ${Math.round(budgetMinor)}) as over_budget` : ', false as over_budget';
  const budgetPart = budgetMinor
    ? `, (p.price_minor > ${Math.round(budgetMinor)}) asc, abs(p.price_minor - ${Math.round(budgetMinor)})`
    : '';""")

patch('src/app/api/wish/match/route.ts',
"           p.kind, pr.display_name as conditer_name, pr.city,",
"           p.kind, pr.display_name as conditer_name, pr.city${overSel},")

patch('src/app/api/wish/match/route.ts',
"    order by score desc${budgetPart}, p.created_at desc\n    limit 4`;",
"    order by score desc${budgetPart}, p.created_at desc\n    limit ${limit}`;")

patch('src/app/api/wish/match/route.ts',
"  return rows.map(({ score: _score, ...item }) => ({ ...item, price_minor: Number(item.price_minor) }));",
"  return rows.map(({ score: _score, ...item }) => ({ ...item, price_minor: Number(item.price_minor), over_budget: Boolean(item.over_budget) }));")

patch('src/app/api/wish/match/route.ts',
"        if (budgetMinor == null || budgetMinor <= 0) return HTTP.badRequest('Бюджет: некорректная сумма');",
"        if (budgetMinor == null || budgetMinor <= 0 || budgetMinor > 100_000_000_00) return HTTP.badRequest('Бюджет: некорректная сумма');")

patch('src/app/api/wish/match/route.ts',
"      const eventDate = body?.event_date && /^\\d{4}-\\d{2}-\\d{2}$/.test(body.event_date) ? body.event_date : null;\n      const city = body?.city?.trim().slice(0, 80) || null;",
"""      const eventDate = body?.event_date && isValidCalendarDate(body.event_date) ? body.event_date : null;
      if (body?.event_date && eventDate == null) return HTTP.badRequest('Дата события: укажите реальную календарную дату');
      const city = body?.city?.trim().slice(0, 80) || null;
      const refUrls = Array.isArray(body?.ref_urls) ? body.ref_urls.filter((u) => typeof u === 'string' && u.startsWith('/uploads/')).slice(0, 3) : [];""")

patch('src/app/api/wish/match/route.ts',
"      const clarify = detailsHint ? null : 'Уточните, пожалуйста: по какому поводу и на какую дату нужен результат? Так подбор будет точнее.';",
"""      const clarify = detailsHint ? null : 'Уточните, пожалуйста: по какому поводу и на какую дату нужен результат? Так подбор будет точнее.';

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
        : '';""")

patch('src/app/api/wish/match/route.ts',
"      let summary = summaryByIntent[intent]!;\n      if (otherCity)",
"      let summary = summaryByIntent[intent]! + budgetNote + dateNote;\n      if (otherCity)")

patch('src/app/api/wish/match/route.ts',
"""            `insert into public.wishes(user_id, text, budget_minor, event_date, city, intent, matched)
             values ($1, $2, $3, $4, $5, $6, $7::jsonb) returning id`,
            [user.id, fullText.slice(0, 2000), budgetMinor, eventDate, city, intent, JSON.stringify(matched)]""",
"""            `insert into public.wishes(user_id, text, budget_minor, event_date, city, intent, matched, refs, clarify_q, clarify_a, result)
             values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10, $11::jsonb) returning id`,
            [
              user.id, fullText.slice(0, 2000), budgetMinor, eventDate, city, intent, JSON.stringify(matched),
              JSON.stringify(refUrls), clarify ?? null, body?.answer?.trim()?.slice(0, 500) ?? null,
              JSON.stringify({ summary, intent, products: products.map((p) => ({ slug: p.slug, over_budget: p.over_budget })), services: services.map((s) => ({ slug: s.slug, over_budget: s.over_budget })) }),
            ]""")

# ---------- wish/page.tsx (?from=<wishId>) ----------
patch('src/app/wish/page.tsx',
"type WishSearchParams = { text?: string };",
"type WishSearchParams = { text?: string; from?: string };")

patch('src/app/wish/page.tsx',
"""  const profile = user
    ? await queryOne<{ city: string | null }>(`select city from public.profiles where id = $1`, [user.id])
    : null;

  return (""",
"""  const profile = user
    ? await queryOne<{ city: string | null }>(`select city from public.profiles where id = $1`, [user.id])
    : null;

  // История желаний (ТЗ §6.3): повторный подбор со своими исходными условиями (?from=<wishId>)
  let fromWish: { text: string; budget: string; event_date: string; city: string; refs: { url: string }[] } | null = null;
  if (user && sp.from && /^[0-9a-f-]{36}$/i.test(sp.from)) {
    const row = await queryOne<{ text: string; budget_minor: string | null; event_date: string | null; city: string | null; refs: { url: string }[] }>(
      `select text, budget_minor, event_date, city, refs from public.wishes where id = $1 and user_id = $2`,
      [sp.from, user.id]
    );
    if (row) {
      fromWish = {
        text: row.text,
        budget: row.budget_minor ? String(Number(row.budget_minor) / 100) : '',
        // node-pg возвращает DATE как JS Date — приводим к строке YYYY-MM-DD для input[type=date]
        event_date: row.event_date ? new Date(row.event_date).toISOString().slice(0, 10) : '',
        city: row.city ?? '',
        refs: row.refs ?? [],
      };
    }
  }

  return (""")

patch('src/app/wish/page.tsx',
"        authorized={Boolean(user)} initialText={(sp.text ?? '').slice(0, 300)} />",
"        authorized={Boolean(user)} initialText={(sp.text ?? '').slice(0, 300)} initialWish={fromWish} />")

print('PATCHED:', PATCHED)

// Единицы измерения складского учёта (ТЗ §3, §4).
// Базовые единицы: г / мл / шт. Пересчёт массы в объём запрещён (нет подтверждённой
// плотности конкретного ингредиента): группы mass / volume / count несмешиваемы.
// Ложки (ч.л./ст.л.) к базовой единице не сводятся без плотности — остаются
// «ручными» строками с явным признаком.

export type BaseUnit = 'г' | 'мл' | 'шт';
export type AnyUnit = BaseUnit | 'кг' | 'л' | 'ч.л.' | 'ст.л.' | 'упак';

export function unitGroup(u: string): 'mass' | 'volume' | 'count' | 'spoon' | null {
  if (u === 'г' || u === 'кг') return 'mass';
  if (u === 'мл' || u === 'л') return 'volume';
  if (u === 'шт' || u === 'упак') return 'count';
  if (u === 'ч.л.' || u === 'ст.л.') return 'spoon';
  return null;
}

// В базовую единицу; null — нельзя без плотности (ложки) или единица неизвестна
export function toBase(qty: number, unit: string): { qty: number; unit: BaseUnit } | null {
  const g = unitGroup(unit);
  if (g === 'mass') return { qty: unit === 'кг' ? qty * 1000 : qty, unit: 'г' };
  if (g === 'volume') return { qty: unit === 'л' ? qty * 1000 : qty, unit: 'мл' };
  if (g === 'count' && unit === 'шт') return { qty, unit: 'шт' };
  return null;
}

// Покупочная единица по базовой (закупка кг/л/шт, хранение — г/мл/шт)
export function defaultPurchaseUnit(base: BaseUnit): 'кг' | 'л' | 'шт' {
  return base === 'г' ? 'кг' : base === 'мл' ? 'л' : 'шт';
}

// Форматирование количества для интерфейса (г/мл — целые, шт — до 1 знака)
export function formatQtyBase(qty: number, unit: BaseUnit): string {
  const rounded = unit === 'шт' ? Math.round(qty * 10) / 10 : Math.round(qty);
  return `${rounded.toLocaleString('ru-RU')} ${unit}`;
}

// Парсинг численного ввода с единицей из UI («1.5 кг», «500 г», «2 шт») → базовые единицы.
// Возвращает null при некорректном вводе или несводимой единице.
export function parseQtyInput(raw: string): { qty: number; unit: BaseUnit } | null {
  const m = raw.trim().replace(',', '.').match(/^(\d+(?:\.\d+)?)\s*(кг|г|гр|л|мл|шт|ч\.?\s?л|ст\.?\s?л)?\.?$/i);
  if (!m?.[1]) return null;
  const qty = parseFloat(m[1]);
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const u = (m[2] ?? '').toLowerCase().replace(/\s/g, '');
  const res = toBase(qty, u === '' ? (qty > 1000 ? 'г' : 'кг') : u === 'гр' ? 'г' : u);
  if (!res) return null;
  return { qty: Math.round(res.qty * 1000) / 1000, unit: res.unit };
}

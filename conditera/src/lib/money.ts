// Форматирование денег (общее для сервера и клиента — не тянет next/server).
export function money(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: 0 }).format(minor / 100);
}

export function formatMoneyPrecise(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(minor / 100);
}

// Этап D (программа оздоровления): целочисленный парсинг денежных сумм без плавающей точки.
// Ввод: строка или число в рублях ('6500', '6500.5', '6500,55'). Выход: копейки (integer minor).
// Возвращает null для некорректного ввода — вызывающий код обязан отклонить запрос.
// Точность: строка разбирается по разрядам, все операции целочисленные, результат проверяется
// на Number.isSafeInteger (верхняя граница: 999 999 999.99 ₽ → 99 999 999 999 коп. < 2^53).
export function parseAmountToMinorRub(input: string | number): number | null {
  const s = String(input).trim().replace(/\s|\u00a0/g, '').replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
  const dot = s.indexOf('.');
  const rub = dot === -1 ? s : s.slice(0, dot);
  const frac = dot === -1 ? '' : s.slice(dot + 1);
  const minor = Number(rub) * 100 + Number((frac + '00').slice(0, 2));
  return Number.isSafeInteger(minor) ? minor : null;
}

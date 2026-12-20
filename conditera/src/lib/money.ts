// Форматирование денег (общее для сервера и клиента — не тянет next/server).
export function money(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency, maximumFractionDigits: 0 }).format(minor / 100);
}

export function formatMoneyPrecise(minor: number, currency = 'RUB'): string {
  return new Intl.NumberFormat('ru-RU', { style: 'currency', currency }).format(minor / 100);
}

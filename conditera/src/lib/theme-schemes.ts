// Цветовые схемы Conditera: акцентные палитры поверх базовой темы (light/dark управляет next-themes).
// Схема хранится в localStorage и применяется атрибутом data-scheme на <html> (см. globals.css).
export type Scheme = { slug: string; title: string; hint: string; swatch: string };

export const SCHEMES: Scheme[] = [
  { slug: 'berry',   title: 'Клубника со сливками', hint: 'Фирменная: ягодный акцент', swatch: '#A52E50' },
  { slug: 'caramel', title: 'Карамель',             hint: 'Тёплый янтарь и топлёное молоко', swatch: '#B4691E' },
  { slug: 'mint',    title: 'Мята',                 hint: 'Свежий зелёный, «фитнес-десерты»', swatch: '#2E7A5F' },
  { slug: 'lavender', title: 'Лаванда',            hint: 'Нежная лавандовая глазурь', swatch: '#6D5BA8' },
  { slug: 'cocoa',   title: 'Шоколад',              hint: 'Горький какао и взбитые сливки', swatch: '#6B3F2E' },
];

export const SCHEME_KEY = 'conditera-scheme';
export const DEFAULT_SCHEME = 'berry';

export function isScheme(slug: string): boolean {
  return SCHEMES.some((s) => s.slug === slug);
}

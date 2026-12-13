// Генерация SVG-иллюстраций dev-каталога (vitринные товары).
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const DIR = '/home/z/my-project/conditera/public/products';
mkdirSync(DIR, { recursive: true });

const P = {
  'tor-medovik-uezdnyy': { bg: '#E9D7B8', a: '#C05268', b: '#6E4B37', label: 'Медовик', emoji: '🍯' },
  'det-tort-fairytale': { bg: '#FAE1E6', a: '#A63D54', b: '#8A6647', label: 'Детский торт', emoji: '🎂' },
  'svad-dvuh-yarus': { bg: '#F3EADB', a: '#C05268', b: '#DCC49D', label: 'Свадебный', emoji: '💍' },
  'bento-malenkiy': { bg: '#FDF2F4', a: '#E59AA9', b: '#6E4B37', label: 'Бенто', emoji: '🧁' },
  'makaroni-12': { bg: '#FAE1E6', a: '#C05268', b: '#8A6647', label: 'Макарони', emoji: '🍪' },
  'kapkeyki-yagoda-9': { bg: '#EADFC9', a: '#A63D54', b: '#6E4B37', label: 'Капкейки', emoji: '🧁' },
  'zeffir-15': { bg: '#FDF2F4', a: '#E59AA9', b: '#DCC49D', label: 'Зефир', emoji: '🍬' },
  'sweet-stol-20': { bg: '#E9D7B8', a: '#C05268', b: '#593A29', label: 'Сладкий стол', emoji: '🎉' },
  'pryaniki-10': { bg: '#EADFC9', a: '#8A6647', b: '#C05268', label: 'Пряники', emoji: '🍪' },
  'konfety-16': { bg: '#FAE1E6', a: '#8C3044', b: '#DCC49D', label: 'Конфеты', emoji: '🍫' },
  'vyezd-konditer-3h': { bg: '#F3EADB', a: '#A63D54', b: '#8A6647', label: 'Выездной кондитер', emoji: '👨‍🍳' },
  'mk-kapkeyki': { bg: '#EADFC9', a: '#C05268', b: '#6E4B37', label: 'Мастер-класс', emoji: '🎓' },
};

for (const [slug, p] of Object.entries(P)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${p.bg}"/>
      <stop offset="1" stop-color="#FDFBF7"/>
    </linearGradient>
  </defs>
  <rect width="800" height="600" fill="url(#g)"/>
  <circle cx="400" cy="290" r="150" fill="${p.a}" opacity="0.85"/>
  <circle cx="400" cy="290" r="100" fill="${p.b}" opacity="0.8"/>
  <circle cx="360" cy="240" r="24" fill="#FDFBF7" opacity="0.9"/>
  <text x="400" y="505" text-anchor="middle" font-family="Arial, sans-serif" font-size="30" fill="#2B2724" font-weight="600">${p.label}</text>
  <text x="400" y="545" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#6B655E">Иллюстрация dev-каталога Conditera</text>
</svg>`;
  writeFileSync(resolve(DIR, `${slug}.svg`), svg);
}
console.log(`[svg] создано ${Object.keys(P).length} иллюстраций в ${DIR}`);

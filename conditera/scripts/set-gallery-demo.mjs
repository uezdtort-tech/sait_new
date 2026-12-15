// Демо-данные галереи: у нескольких товаров — несколько фото, аллергены, сахарозаменители.
// Идемпотентно: обновляет конкретные slug по умолчанию.
import { Client } from 'pg';
import { dbConfig } from './runtime/env.mjs';

const cfg = dbConfig();
const client = new Client({ connectionString: cfg.connectionString });
await client.connect();

const updates = [
  {
    slug: 'tor-medovik-uezdnyy',
    photos: [
      { url: '/products/tor-medovik-uezdnyy.svg', kind: 'render', alt: 'Торт «Медовик уездный» — общий вид' },
      { url: '/products/svad-dvuh-yarus.svg', kind: 'render', alt: 'Торт «Медовик уездный» — вид сбоку' },
      { url: '/products/pryaniki-10.svg', kind: 'render', alt: 'Торт «Медовик уездный» — декор' },
      { url: '/products/konfety-16.svg', kind: 'render', alt: 'Торт «Медовик уездный» — подача' },
    ],
    allergens: ['Глютен (мука)', 'Яйца', 'Молоко (лактоза)', 'Мёд'],
    sugar: [],
  },
  {
    slug: 'makaroni-12',
    photos: [
      { url: '/products/makaroni-12.svg', kind: 'render', alt: 'Макарони ассорти — коробка' },
      { url: '/products/kapkeyki-yagoda-9.svg', kind: 'render', alt: 'Макарони ассорти — крупные планы' },
      { url: '/products/bento-malenkiy.svg', kind: 'render', alt: 'Макарони ассорти — упаковка' },
    ],
    allergens: ['Яйца', 'Орехи', 'Молоко (лактоза)'],
    sugar: ['Стевия', 'Эритрит'],
  },
  {
    slug: 'zeffir-15',
    photos: [
      { url: '/products/zeffir-15.svg', kind: 'render', alt: 'Зефир ассорти — набор' },
      { url: '/products/makaroni-12.svg', kind: 'render', alt: 'Зефир ассорти — деталь' },
    ],
    allergens: ['Яйца'],
    sugar: ['Сорбит', 'Сироп топинамбура'],
  },
];

for (const u of updates) {
  const res = await client.query(
    `update public.products set photos = $1::jsonb, allergens = $2, sugar_substitutes = $3, updated_at = now() where slug = $4`,
    [JSON.stringify(u.photos), u.allergens, u.sugar, u.slug]
  );
  console.log(`[demo] ${u.slug}: photos=${u.photos.length} allergens=${u.allergens.length} sugar=${u.sugar.length} → rows ${res.rowCount}`);
}
await client.end();

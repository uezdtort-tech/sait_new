#!/usr/bin/env node
// Загрузка реальных фотографий витрины через z-ai image-search (OSS-ссылки) → локальные файлы public/images/.
// Файлы скачиваются в проект; зависимости от внешних URL в рантайме нет.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = '/home/z/my-project/conditera';
const OUT = resolve(ROOT, 'public/images');
mkdirSync(OUT, { recursive: true });

// [имя файла, запрос]
const JOBS = [
  ['hero-cake.jpg', 'chocolate drip cake with fresh berries strawberries raspberries on cake stand, cozy light background'],
  ['hero-macarons.jpg', 'pastel french macarons on marble table, soft light'],
  ['hero-slice.jpg', 'layered berry cake slice with cream on plate, light cozy background'],
  ['promo-slice.jpg', 'honey cake slice with berries and cream on pink background'],
  ['confectioner.jpg', 'woman confectioner decorating cake in bright bakery kitchen'],
  ['p-tor-medovik.jpg', 'classic russian honey cake medovik with sour cream frosting'],
  ['p-det-tort.jpg', 'kids birthday cake with colorful decorations and sprinkles'],
  ['p-svad-dvuh-yarus.jpg', 'elegant two tier white wedding cake with flowers'],
  ['p-bento.jpg', 'small bento lunchbox cake with lettering, minimal decoration'],
  ['p-makaroni.jpg', 'assorted colorful french macarons box'],
  ['p-kapkeyki.jpg', 'cupcakes with berry cream frosting and fresh berries'],
  ['p-zeffir.jpg', 'russian zefir marshmallow dessert apple pink white'],
  ['p-sweet-stol.jpg', 'sweet dessert table for celebration with cakes and cupcakes'],
  ['p-pryaniki.jpg', 'gingerbread cookies with icing decoration'],
  ['p-konfety.jpg', 'box of handmade chocolates candies assorted'],
  ['p-vyezd-konditer.jpg', 'confectioner making desserts live at event station'],
  ['p-mk.jpg', 'cupcake decorating master class baking workshop'],
];

function fetchJson(query, outPath) {
  const args = ['image-search', '-q', query, '--count', '3', '--no-rank', '--gl', 'us', '-o', outPath];
  execFileSync('z-ai', args, { timeout: 180_000 });
  return JSON.parse(readFileSync(outPath, 'utf8'));
}

function download(url, dest) {
  execFileSync('curl', ['-sL', '-m', '60', '-o', dest, url]);
  const size = existsSync(dest) ? statSync(dest).size : 0;
  return size > 20_000; // файлы меньше 20 КБ считаем мусором
}

const report = [];
for (const [name, query] of JOBS) {
  const dest = resolve(OUT, name);
  if (existsSync(dest) && statSync(dest).size > 20_000) {
    report.push([name, 'cached']);
    continue;
  }
  const tmpJson = `/tmp/imgsearch-${name}.json`;
  try {
    const json = fetchJson(query, tmpJson);
    if (!json.success || !json.results?.length) throw new Error(json.error || 'нет результатов');
    let ok = false;
    for (const r of json.results) {
      try {
        if (download(r.original_url, dest)) { ok = true; break; }
      } catch { /* пробуем следующий */ }
    }
    report.push([name, ok ? 'ok' : 'download-failed']);
  } catch (e) {
    report.push([name, `search-failed: ${String(e.message).slice(0, 60)}`]);
  }
}

for (const [name, status] of report) console.log(`[images] ${name}: ${status}`);
const okCount = report.filter(([, s]) => s === 'ok' || s === 'cached').length;
console.log(`[images] готово: ${okCount}/${JOBS.length}`);

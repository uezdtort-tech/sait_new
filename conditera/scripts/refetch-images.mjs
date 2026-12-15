#!/usr/bin/env node
// Точечный перезапрос отдельных фото витрины (заменяет файлы в public/images).
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = '/home/z/my-project/conditera/public/images';

const JOBS = [
  ['p-vyezd-konditer.jpg', 'pastry chef decorating cake at live dessert station closeup hands'],
];

for (const [name, query] of JOBS) {
  const dest = resolve(OUT, name);
  const tmpJson = `/tmp/refetch-${name}.json`;
  rmSync(dest, { force: true });
  execFileSync('z-ai', ['image-search', '-q', query, '--count', '4', '--no-rank', '--gl', 'us', '-o', tmpJson], { timeout: 180_000 });
  const json = JSON.parse(readFileSync(tmpJson, 'utf8'));
  if (!json.success || !json.results?.length) { console.log(`[refetch] ${name}: нет результатов`); continue; }
  let ok = false;
  for (const r of json.results) {
    try {
      execFileSync('curl', ['-sL', '-m', '60', '-o', dest, r.original_url]);
      if (existsSync(dest) && statSync(dest).size > 20_000) { ok = true; break; }
    } catch { /* следующая попытка */ }
  }
  console.log(`[refetch] ${name}: ${ok ? 'ok' : 'не удалось'}`);
}

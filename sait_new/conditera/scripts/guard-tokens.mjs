#!/usr/bin/env node
/*
  GUARD ТОКЕНОВ (ТЗ §5.1, §5.4.1-5.4.2): не даёт появиться новым произвольным
  визуальным значениям в компонентах и страницах, минуя дизайн-систему.
  Скан: hex-цвета, произвольные text-[Npx], z-index. Существующие осознанные
  значения — в tests/design-exceptions.json (документ с обоснованиями).
  Новое значение падает с подсказкой: внести в токены (globals.css) или
  осознанно в exceptions. Запуск: npm run guard:tokens.
*/
import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const EXC_PATH = join(ROOT, 'tests/design-exceptions.json');

// --sync: первичная фиксация фактических значений как документированных исключений
// (используется ОДИН раз при внедрении системы; далее только добавление осознанных значений)
const SYNC = process.argv.includes('--sync');
const exceptions = existsSync(EXC_PATH)
  ? JSON.parse(readFileSync(EXC_PATH, 'utf8'))
  : { hex: [], fontSizes: [], zIndexes: [] };

const hexRe = /#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g;
const fsRe = /text-\[(?:font-)?(?:size:)?\d+px\]/g;
const zRe = /z-\[\d+\]/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(tsx|ts)$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(SRC);
const violations = [];
let hexCount = 0;

for (const file of files) {
  const rel = relative(ROOT, file).replaceAll('\\', '/');
  const src = readFileSync(file, 'utf8');
  const lines = src.split('\n');

  for (const m of src.matchAll(hexRe)) {
    const hex = m[0].toUpperCase();
    hexCount++;
    const lineNo = src.slice(0, m.index).split('\n').length;
    if (!exceptions.hex.some((x) => x.value.toUpperCase() === hex)) {
      violations.push(`${rel}:${lineNo}: новый hex ${hex} — внесите в дизайн-токены (globals.css) или tests/design-exceptions.json с обоснованием`);
    }
  }
  for (const m of src.matchAll(fsRe)) {
    const lineNo = src.slice(0, m.index).split('\n').length;
    if (!exceptions.fontSizes.includes(m[0])) {
      violations.push(`${rel}:${lineNo}: новый произвольный размер текста ${m[0]} — используйте типографические токены (text-sm/base/lg/xl…) или tests/design-exceptions.json`);
    }
  }
  for (const m of src.matchAll(zRe)) {
    const lineNo = src.slice(0, m.index).split('\n').length;
    if (!exceptions.zIndexes.includes(m[0])) {
      violations.push(`${rel}:${lineNo}: новый произвольный z-index ${m[0]} — используйте слои дизайн-системы (z-40 шапка, z-50 панели, z-70 drawer) или tests/design-exceptions.json`);
    }
  }
}

if (SYNC) {
  const found = new Map();
  for (const file of files) {
    const rel = relative(ROOT, file).replaceAll('\\', '/');
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(hexRe)) {
      const hex = m[0].toUpperCase();
      const lineNo = src.slice(0, m.index).split('\n').length;
      if (!found.has(hex)) found.set(hex, { value: hex, reason: '', where: [] });
      found.get(hex).where.push(`${rel}:${lineNo}`);
    }
  }
  const merged = new Map(exceptions.hex.map((x) => [x.value.toUpperCase(), x]));
  for (const [hex, v] of found) {
    if (!merged.has(hex)) merged.set(hex, { value: hex, reason: 'зафиксировано при внедрении guard-системы (ТЗ §5.4.2); осознанное значение — не удалять без аудита', where: v.where.slice(0, 6) });
  }
  exceptions.hex = [...merged.values()];
  const allFs = new Set(exceptions.fontSizes);
  const allZ = new Set(exceptions.zIndexes);
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(fsRe)) allFs.add(m[0]);
    for (const m of src.matchAll(zRe)) allZ.add(m[0]);
  }
  exceptions.fontSizes = [...allFs];
  exceptions.zIndexes = [...allZ];
  writeFileSync(EXC_PATH, JSON.stringify(exceptions, null, 1));
  console.log(`guard:tokens --sync — зафиксировано: hex ${exceptions.hex.length}, размеры ${exceptions.fontSizes.length}, z-index ${exceptions.zIndexes.length} → ${relative(ROOT, EXC_PATH)}`);
  process.exit(0);
}

console.log(`guard:tokens — файлы: ${files.length}, hex-значений: ${hexCount}, исключений: ${exceptions.hex.length}`);
if (violations.length) {
  console.error(`\nНАРУШЕНИЯ ДИЗАЙН-СИСТЕМЫ (${violations.length}):\n` + violations.join('\n'));
  process.exit(1);
}
console.log('guard:tokens — новых произвольных значений нет ✓');

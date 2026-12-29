#!/usr/bin/env node
// Перепись ПДн в pg_dump (plain SQL, gzip): построчный парсер COPY-блоков.
// Печатает ТОЛЬКО счётчики и маскированные примеры — значения не выводятся.
// Использование: node scripts/dev/dump-census.mjs <dump.sql(.gz)>
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const file = process.argv[2];
if (!file) { console.error('usage: dump-census.mjs <dump.sql(.gz)>'); process.exit(2); }
const buf = readFileSync(file);
const sql = file.endsWith('.gz') ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
const lines = sql.split('\n');

const PIICOLS = new Set([
  'phone', 'contact_phone', 'delivery_address', 'contact_name', 'inn', 'ogrn',
  'birth_date', 'default_address', 'city', 'legal_name', 'display_name',
  'encrypted_password', 'email', 'token_hash', 'bio', 'comment', 'payload',
  'metadata', 'full_name', 'address', 'notes', 'old_row', 'new_row', 'diff',
]);

function mask(col, v) {
  if (v === null || v === '' || v === '\\N') return '';
  if (col.includes('phone')) return `${v.slice(0, 4)}***${v.slice(-2)}`;
  if (col === 'email') {
    const at = v.indexOf('@');
    if (at < 1) return `${v.slice(0, 4)}***`;
    return `${v.slice(0, 2)}***@${v.slice(at + 1, at + 3)}***`;
  }
  if (col === 'encrypted_password') return `bcrypt(${v.slice(0, 7)}***)`;
  if (col.includes('address')) return `${v.slice(0, 6)}***`;
  if (col === 'inn' || col === 'ogrn') return `${v.slice(0, 2)}***(длина ${v.length})`;
  if (col === 'token_hash') return `hex(${v.length} симв.)***`;
  if (col === 'old_row' || col === 'new_row' || col === 'payload') {
    const emails = (v.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g) || []).length;
    const phones = (v.match(/\+7/g) || []).length;
    return `json(${v.length} симв.), email-вхождений: ${emails}, +7-вхождений: ${phones}`;
  }
  return `${v.slice(0, 10).replace(/\t/g, ' ')}***`;
}

let cur = null; // {table, cols, rows:[]}
let blocks = 0;
const flush = () => {
  if (!cur) return;
  blocks++;
  console.log(`${cur.table}: строк ${cur.rows.length}`);
  cur.cols.forEach((c, i) => {
    if (!PIICOLS.has(c)) return;
    let filled = 0; let sample = '';
    for (const r of cur.rows) {
      const v = r[i] ?? '\\N';
      if (v !== '\\N' && v !== '') {
        filled++;
        if (!sample) sample = mask(c, v);
      }
    }
    if (filled > 0) console.log(`   ${c}: заполнено ${filled}/${cur.rows.length}, пример: ${sample}`);
  });
  cur = null;
};

for (const line of lines) {
  const m = line.startsWith('COPY ') ? line.match(/^COPY ([a-z_0-9.]+) \(([^)]*)\) FROM stdin;$/) : null;
  if (m) { flush(); cur = { table: m[1], cols: m[2].split(',').map((c) => c.trim().replace(/^"|"$/g, '')), rows: [] }; continue; }
  if (cur) {
    if (line === '\\.') { flush(); continue; }
    if (cur.rows.length < 100000) cur.rows.push(line.split('\t'));
  }
}
flush();
console.log(`\nитого COPY-блоков: ${blocks}`);

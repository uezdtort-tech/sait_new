#!/usr/bin/env node
// Анализ дампа БД на персональные данные (ПДн). Печатает ТОЛЬКО счётчики и
// маскированные примеры — сами значения (email, телефоны, имена, хеши, токены)
// не выводятся ни в терминал, ни в логи (ТЗ: не печатать чувствительные значения).
// Использование: node scripts/dev/analyze-dump-pii.mjs <dump.sql.gz>
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const file = process.argv[2];
if (!file) { console.error('usage: analyze-dump-pii.mjs <dump.sql.gz>'); process.exit(2); }
const sql = gunzipSync(readFileSync(file)).toString('utf8');

// ---------- маскировка: не печатать значения ----------
const maskEmail = (e) => { const [l, d] = e.split('@'); return `${l.slice(0, 2)}***@${d.slice(0, 2)}***`; };
const maskPhone = (p) => `${p.slice(0, 4)}***${p.slice(-2)}`;
const maskGeneric = (v) => `${v.slice(0, 2)}***(${v.length} симв.)`;

// ---------- структура: таблицы и их INSERT-строки ----------
const tables = {};
const createRe = /^CREATE TABLE ([a-z_0-9".]+)\s*\(/gim;
for (const m of sql.matchAll(createRe)) {
  const t = m[1].replace(/"/g, '');
  tables[t] = { inserts: 0, sample: null };
}
const insertRe = /^INSERT INTO ([a-z_0-9".]+)\./gim;
for (const m of sql.matchAll(insertRe)) {
  const t = m[1].replace(/"/g, '');
  if (!tables[t]) tables[t] = { inserts: 0, sample: null };
  tables[t].inserts++;
}
// COPY FROM может не быть в этом дампе; pg_dump по умолчанию пишет INSERT (см. опции db-backup)

// ---------- категории ПДн ----------
const emails = [...new Set(sql.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])];
const excludeEmailDomains = ['conditera.ru']; // системные служебные адреса считаем отдельно
const realEmails = emails.filter((e) => !excludeEmailDomains.some((d) => e.toLowerCase().endsWith('@' + d)));
const systemEmails = emails.filter((e) => !realEmails.includes(e));

const phones = (sql.match(/\+7[\s(-]?\d{3}[\s)-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/g) || [])
  .concat(sql.match(/\b8\(?\d{3}\)?\d{3}-?\d{2}-?\d{2}\b/g) || []);
const uniqPhones = [...new Set(phones)];

const bcryptHashes = sql.match(/\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}/g) || [];
const pgMd5Hashes = sql.match(/\bmd5[0-9a-f]{32}\b/g) || [];
const jwts = sql.match(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) || [];
const hexTokens = [...new Set((sql.match(/\b[0-9a-f]{40,}\b/gi) || []))];
const uuidValues = [...new Set(sql.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi) || [])];

// Идентификационные/платёжные маркеры
const paymentMarkers = ['сбп', 'перевод', 'карт', 'invoice', 'receipt', 'payment'].map((k) => k);
const auditLines = (sql.match(/^INSERT INTO [a-z_0-9".]*audit[a-z_0-9".]*/gim) || []).length;

// Колонки ключевых таблиц (смотрим только ИМЕНА колонок, не значения)
function columnsOf(table) {
  const re = new RegExp(`CREATE TABLE [\\w".]*${table}[\\w".]*\\s*\\(([^;]+?)\\);`, 'i');
  const m = sql.match(re);
  if (!m) return null;
  return m[1].split('\n').map((l) => l.trim().split(/\s+/)[0].replace(/^"|"$/g, '')).filter((c) => c && !c.startsWith('--'));
}

const out = { tables: {}, pii: {}, columns: {} };
for (const [t, v] of Object.entries(tables)) if (v.inserts > 0) out.tables[t] = v.inserts;

out.pii.emails_total_uniq = emails.length;
out.pii.emails_real_uniq = realEmails.length;
out.pii.emails_real_examples_masked = realEmails.slice(0, 2).map(maskEmail);
out.pii.emails_system_uniq = systemEmails.length;
out.pii.phones_uniq = uniqPhones.length;
out.pii.phones_examples_masked = uniqPhones.slice(0, 2).map(maskPhone);
out.pii.bcrypt_password_hashes = bcryptHashes.length;
out.pii.pg_md5_hashes = pgMd5Hashes.length;
out.pii.jwt_tokens = jwts.length;
out.pii.long_hex_secrets = hexTokens.length;
out.pii.uuid_values_uniq = uuidValues.length;
out.pii.audit_insert_statements = auditLines;

for (const t of ['profiles', 'organizations', 'orders', 'auth.users', 'users', 'wishes', 'reviews', 'calculation_history', 'settlements', 'payments']) {
  const cols = columnsOf(t);
  if (cols) out.columns[t] = cols;
}

console.log(JSON.stringify(out, null, 2));

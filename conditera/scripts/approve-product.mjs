#!/usr/bin/env node
// Одобрение карточки модератором БД (для e2e-проверки витрины): approve + включение.
import { Client } from 'pg';
import { dbConfig } from './runtime/env.mjs';

const slug = process.argv[2];
if (!slug) { console.error('usage: node approve-product.mjs <slug>'); process.exit(1); }
const client = new Client({ connectionString: dbConfig().connectionString });
await client.connect();
const res = await client.query(
  `update public.products set moderation_state='approved', is_active=true, updated_at=now() where slug=$1 returning id, title`,
  [slug]
);
console.log(`[approve] ${slug}: rows=${res.rowCount} ${res.rows[0]?.title ?? ''}`);
await client.end();

#!/usr/bin/env node
// Генератор ключей Supabase Storage (HS256-JWT с role anon/service_role, подписанные JWT_SECRET).
// Ключи соответствуют контракту storage-api (docker/compose.yml: ANON_KEY/SERVICE_KEY).
// Usage: JWT_SECRET=... node scripts/gen-storage-keys.mjs
//        либо node scripts/gen-storage-keys.mjs <путь-к-.env.docker> (читает JWT_SECRET оттуда)
import { createHmac } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function signJwt(payload, secret) {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const sig = b64url(createHmac('sha256', secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${sig}`;
}

function readJwtSecret(file) {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (file && existsSync(file)) {
    const m = readFileSync(file, 'utf8').match(/^JWT_SECRET=(.+)$/m);
    if (m) return m[1].trim();
  }
  console.error('JWT_SECRET не задан (env или путь к .env.docker как argv[1])');
  process.exit(1);
}

const secret = readJwtSecret(process.argv[2]);
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 10 * 365 * 24 * 3600; // 10 лет — долгоживущие API-ключи runtime
const anon = signJwt({ role: 'anon', iss: 'conditera', iat, exp }, secret);
const service = signJwt({ role: 'service_role', iss: 'conditera', iat, exp }, secret);
console.log(`STORAGE_ANON_KEY=${anon}`);
console.log(`STORAGE_SERVICE_KEY=${service}`);

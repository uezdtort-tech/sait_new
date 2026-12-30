#!/usr/bin/env node
// Запуск идемпотентных сидов: основной (roles/users/catalog/...) + библиотека начинок
// «Начинки.xlsx» (cake_components + recipes). Оба безопасно перезапускать.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const run = (p) => spawnSync('node', [resolve(import.meta.dirname, '..', '..', 'scripts', p)], { stdio: 'inherit' });
const r1 = run('seed.mjs');
const r2 = run('seed-fillings-library.mjs');
process.exit(r1.status || r2.status || 0);

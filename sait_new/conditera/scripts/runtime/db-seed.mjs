#!/usr/bin/env node
// Запуск идемпотентных сидов: основной (roles/users/catalog/...) + библиотека начинок
// «Начинки.xlsx» (cake_components + recipes) + единая номенклатура ингредиентов и карта
// связей рецептур (production economics). Все безопасно перезапускать.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const run = (p) => spawnSync('node', [resolve(import.meta.dirname, '..', '..', 'scripts', p)], { stdio: 'inherit' });
const r1 = run('seed.mjs');
const r2 = run('seed-fillings-library.mjs');
const r3 = run('seed-ingredient-nomenclature.mjs');
process.exit(r1.status || r2.status || r3.status || 0);

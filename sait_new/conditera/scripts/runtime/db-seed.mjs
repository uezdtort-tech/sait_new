#!/usr/bin/env node
// Запуск идемпотентного сида.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const r = spawnSync('node', [resolve(import.meta.dirname, '..', '..', 'scripts', 'seed.mjs')], { stdio: 'inherit' });
process.exit(r.status || 0);

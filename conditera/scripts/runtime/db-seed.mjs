#!/usr/bin/env node
// Запуск идемпотентного сида.
import { spawnSync } from 'node:child_process';
const r = spawnSync('node', ['/home/z/my-project/conditera/scripts/seed.mjs'], { stdio: 'inherit' });
process.exit(r.status || 0);

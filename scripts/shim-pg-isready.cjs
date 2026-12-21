#!/usr/bin/env node
// pg_isready shim (песочница: zonky-бинари не содержат pg_isready). Аргументы: -h host -p port -t timeout
let Client;
try { ({ Client } = require('/home/z/my-project/sait_new/conditera/node_modules/pg')); }
catch { ({ Client } = require('pg')); }

const argv = process.argv.slice(2);
const get = (flag, dflt) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : dflt; };
const host = get('-h', '127.0.0.1');
const port = Number(get('-p', '5432'));
const c = new Client({ host, port, user: get('-U', 'postgres'), database: 'postgres', connectionTimeoutMillis: 2000 });
c.connect()
  .then(async () => { await c.query('select version()'); process.stdout.write(`127.0.0.1:${port} - accepting connections\n`); return c.end(); })
  .then(() => process.exit(0))
  .catch(() => process.exit(1));

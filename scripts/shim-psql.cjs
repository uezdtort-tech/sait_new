#!/usr/bin/env node
// psql shim (песочница: zonky-бинари не содержат psql). Поддержка паттернов runtime-скриптов:
//   -h host -p port -U user -d db [-v X] (-c sql | -tAc sql | -Atc sql)
let Client;
try { ({ Client } = require('/home/z/my-project/sait_new/conditera/node_modules/pg')); }
catch { ({ Client } = require('pg')); }

const argv = process.argv.slice(2);
const get = (flag, dflt) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : dflt; };
const has = (flag) => argv.includes(flag);
const host = get('-h', '127.0.0.1');
const port = Number(get('-p', '5432'));
const user = get('-U', 'postgres');
const db = get('-d', 'postgres');
// поддержка комбинированных флагов вида -tAc / -Atc (SQL — следующий токен)
const cIdx = argv.indexOf('-c') >= 0 ? argv.indexOf('-c') : argv.findIndex((a) => /^-t?A?c$|^-Atc$/.test(a));
const sql = cIdx >= 0 ? argv[cIdx + 1] : null;
if (sql == null) { console.error('psql shim: не найден -c SQL'); process.exit(2); }

const c = new Client({ host, port, user, database: db });
c.connect()
  .then(() => c.query(sql))
  .then((res) => {
    const results = Array.isArray(res) ? res : [res];
    for (const r of results) {
      if (r.rows && r.rows.length) {
        for (const row of r.rows) process.stdout.write(Object.values(row).join('|') + '\n');
      } else if (r.command && !has('-t')) {
        process.stdout.write(`${r.command}${r.rowCount != null ? ' ' + r.rowCount : ''}\n`);
      }
    }
    return c.end();
  })
  .then(() => process.exit(0))
  .catch((e) => { console.error(String(e.message || e)); process.exit(1); });

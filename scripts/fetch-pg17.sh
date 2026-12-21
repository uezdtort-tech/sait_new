#!/bin/bash
# Скачивание портативных PostgreSQL 17 binaries (zonky embedded-postgres) и распаковка в runtime/pg.
# Архив скачивается в собственную пустую директорию /tmp/pgdownload (untrusted content).
set -e
DL=/tmp/pgdownload
rm -rf "$DL" && mkdir -p "$DL" /home/z/my-project/conditera/runtime
cd "$DL"
curl -sS -o pg.jar https://repo1.maven.org/maven2/io/zonky/test/postgres/embedded-postgres-binaries-linux-amd64/17.4.0/embedded-postgres-binaries-linux-amd64-17.4.0.jar
echo "downloaded: $(du -h pg.jar | cut -f1)"
# jar = zip: извлекаем txz, затем распаковываем
python3 -c "import zipfile; zipfile.ZipFile('pg.jar').extract('postgres-linux-x86_64.txz', '.')"
mkdir -p extracted && tar -xJf postgres-linux-x86_64.txz -C extracted
ls extracted/ | head -4
# раскладка под путь из scripts/runtime/env.mjs: runtime/pg/bin
# zonky txz распаковывается плоско (bin/, lib/, share/ на верхнем уровне), но проверяем оба варианта
PG=/home/z/my-project/conditera/runtime/pg
rm -rf "$PG" && mkdir -p "$PG"
if [ -d extracted/postgres ]; then
  cp -r extracted/postgres/* "$PG/"
else
  cp -r extracted/* "$PG/"
fi
"$PG/bin/initdb" --version
echo "PG17_BINARIES_OK"

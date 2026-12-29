// Патч deploy/windows/common.ps1: расширение Assert-RequiredEnv до полного контракта секретов.
// Сохраняет UTF-8 BOM и CRLF-терминаторы файла.
import { readFileSync, writeFileSync } from 'node:fs';

const p = new URL('../../deploy/windows/common.ps1', import.meta.url).pathname;
let t = readFileSync(p, 'utf8');

const oldLine = "    $required = @('JWT_SECRET', 'POSTGRES_PASSWORD', 'CONDITERA_APP_DB_PASSWORD', 'CONDITERA_MIGRATOR_DB_PASSWORD')";
const newLines = [
    '    # Полный контракт docker/initdb/01-runtime-roles.sh + docker/compose.yml (все обязательные ${VAR:?}):',
    '    # частичный .env.docker (от старой версии скрипта) должен падать ЗДЕСЬ,',
    '    # а не на «docker compose up» с непонятной ошибкой initdb.',
    '    $required = @(',
    "        'JWT_SECRET', 'POSTGRES_PASSWORD',",
    "        'CONDITERA_APP_DB_PASSWORD', 'CONDITERA_MIGRATOR_DB_PASSWORD',",
    "        'GOTRUE_DB_PASSWORD', 'STORAGE_DB_PASSWORD', 'AUTHENTICATOR_DB_PASSWORD'",
    '    )',
].join('\r\n');

if (!t.includes(oldLine)) {
    console.error('PATCH: старая строка не найдена — файл уже изменён?');
    process.exit(1);
}
writeFileSync(p, t.replace(oldLine, newLines));
console.log('PATCH OK: Assert-RequiredEnv расширен до 7 секретов (BOM/CRLF сохранены)');

#!/usr/bin/env python3
# Остаток повторного применения: regex-patch waitForURL + .gitignore + git rm --cached .env
import subprocess
from pathlib import Path

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []
for f in ['scripts/e2e-auth.cjs', 'scripts/e2e-service-market.cjs', 'scripts/e2e-builder.cjs', 'scripts/e2e-wish.cjs', 'scripts/e2e-wish-history.cjs']:
    p = ROOT / f
    if not p.exists():
        print(' (skip, новый файл):', f)
        continue
    s = p.read_text(encoding='utf-8')
    n = s.replace("waitForURL('**/cabinet**'", 'waitForURL(/\\/cabinet/')
    if n != s:
        p.write_text(n, encoding='utf-8')
        PATCHED.append(f)

root = Path('/home/z/my-project/sait_new')
(root / '.gitignore').write_text('skills/\nnode_modules/\n.env\n.env.local\n.env*.local\n*.log\n', encoding='utf-8')
r = subprocess.run(['git', 'rm', '--cached', '.env'], cwd=root, capture_output=True, text=True)
assert r.returncode == 0, r.stderr
print('PATCHED:', PATCHED)
print('gitignore + env removed from index: OK')

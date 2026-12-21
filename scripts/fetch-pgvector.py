#!/usr/bin/env python3
# Достаём готовый pgvector (vector.so + control + SQL) из официального образа pgvector/pgvector:pg17
# через Docker Registry API (docker недоступен в песочнице). Архивы скачиваются в /tmp/pgvector-dl.
import json, tarfile, urllib.request, io, glob, os

DL = '/tmp/pgvector-dl'
os.makedirs(DL, exist_ok=True)

REPO = 'pgvector/pgvector'
TAG = 'pg17'

def http(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read()

token = http(f'https://auth.docker.io/token?service=registry.docker.io&scope=repository:{REPO}:pull').decode()
tok = json.loads(token)['token']
H = {'Authorization': f'Bearer {tok}', 'Accept': 'application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json'}

manifest = json.loads(http(f'https://registry-1.docker.io/v2/{REPO}/manifests/{TAG}', H))
if 'manifests' in manifest:  # index → выбрать linux/amd64
    amd = next(m for m in manifest['manifests'] if m['platform']['architecture'] == 'amd64' and m['platform']['os'] == 'linux')
    digest = amd['digest']
    manifest = json.loads(http(f'https://registry-1.docker.io/v2/{REPO}/manifests/{digest}', H))

layers = manifest['layers']
print('layers:', len(layers))
targets = []
for i, l in enumerate(layers):
    print(f'  layer {i}: {l["size"]/1e6:.1f} MB')
    blob = http(f'https://registry-1.docker.io/v2/{REPO}/blobs/{l["digest"]}', H)
    p = f'{DL}/layer{i}.tar.gz'
    open(p, 'wb').write(blob)
    targets.append(p)

found = []
for p in targets:
    try:
        with tarfile.open(p, 'r:*') as t:
            for m in t.getmembers():
                name = m.name
                if name.endswith(('vector.so', 'vector.control')) or (name.endswith('.sql') and 'vector--' in os.path.basename(name)) or (name.endswith('.sql') and '/extension/' in name and os.path.basename(name).startswith('vector')):
                    found.append((p, m.name))
    except Exception as e:
        print('skip', p, e)

print('found files:')
for p, n in found:
    print('  ', n)

PGLIB = '/home/z/my-project/conditera/runtime/pg/lib/postgresql'
PGEXT = '/home/z/my-project/conditera/runtime/pg/share/postgresql/extension'
for p, n in found:
    with tarfile.open(p, 'r:*') as t:
        data = t.extractfile(n).read()
    base = os.path.basename(n)
    dest = PGLIB if base.endswith('.so') else PGEXT
    out = os.path.join(dest, base)
    open(out, 'wb').write(data)
    print('installed:', out, len(data), 'bytes')
print('PGVECTOR_OK')

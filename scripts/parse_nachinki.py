# -*- coding: utf-8 -*-
"""Парсер upload/Начинки.xlsx -> структурированная библиотека начинок для Conditera.

Выход: sait_new/conditera/scripts/data/fillings-library.json
- fillings: 46 позиций для public.cake_components (kind='filling')
- recipes:  46 производственных карт для public.recipes
- extras:   base/soaking/coating/decor, выведенные из состава рецептур
Никаких выдуманных значений: описания/составы/шаги — дословно из файла (лёгкая нормализация пробелов).
"""
import json, re, os

import sys
SRC = sys.argv[1] if len(sys.argv) > 1 else '/home/z/my-project/upload/Начинки.xlsx'
OUT = '/home/z/my-project/sait_new/conditera/scripts/data/fillings-library.json'

import openpyxl
wb = openpyxl.load_workbook(SRC, read_only=True, data_only=True)
sheets = {}
for ws in wb.worksheets:
    rows = []
    for row in ws.iter_rows(values_only=True):
        v = row[0] if row else None
        rows.append('' if v is None else str(v).replace('\n', ' ').strip())
    sheets[ws.title] = rows

# ---------- 1. Нормализованные названия 46 позиций (по «Полный вариант», шум вариантов снят) ----------
NAMES = {
    1: 'Молочная девочка', 2: 'Клубничные облака', 3: 'Малиновый рай', 4: 'Шоколадный бум',
    5: 'Лимонный пирог', 6: 'Чёрный лес (вишня)', 7: 'Карамельные бананы / шоколад',
    8: 'Ванильный пудинг', 9: 'Персик / манго / маракуйя', 10: 'Клубника / банан',
    11: 'Солёная карамель / шоколадный мусс', 12: 'Ванильное мороженое',
    13: 'Апельсиновый шок с корицей', 14: 'Кофейный', 15: 'Миндальный', 16: 'Красный бархат',
    17: 'Медовик', 18: 'Сметанный', 19: 'Муссовый (три шоколада)', 20: 'Черничный',
    21: 'Наполеон', 22: 'Рыжик', 23: 'Клубника со сливками', 24: 'Сметанный с черносливом и орехом',
    25: 'Ореховый', 26: 'Маковый', 27: 'Рафаэлло', 28: 'Грушевый', 29: 'Лесные ягоды',
    30: 'Сливочный', 31: 'Карамельный', 32: 'Прага', 33: 'Шварцвальд', 34: 'Панчо (ананас / персик)',
    35: 'Тирамису', 36: 'Чизкейк', 37: 'Десерт Павлова', 38: 'Американский морковный',
    39: 'Птичье молоко', 40: 'Фисташка / малина', 41: 'Пряная вишня', 42: 'Добош',
    43: 'Савоярди', 44: 'Мильфей', 45: 'Три молока', 46: 'Карпатка',
}

TRANSLIT = {
    'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'e','ж':'zh','з':'z','и':'i','й':'y',
    'к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f',
    'х':'h','ц':'c','ч':'ch','ш':'sh','щ':'sch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',
}
def slugify(n, name):
    s = ''.join(TRANSLIT.get(ch, ch) for ch in name.lower())
    s = re.sub(r'[^a-z0-9]+', '-', s).strip('-')
    return f'fill-{n:02d}-{s}'

# ---------- 2. Разбор «Полный вариант» ----------
pv = sheets['Полный вариант']
# Сильные заголовки: только строки вида «N. Начинка: …» (нумерованные шаги «1. Бисквит: …» не совпадают).
strong = {}
for i, line in enumerate(pv):
    m = re.match(r'^(\d+)\.\s*Начинка:\s*(.*)$', line)
    if m and 1 <= int(m.group(1)) <= 46:
        strong[int(m.group(1))] = i
# Пропущенные номера (компактные секции вроде «37. Десерт Павлова») ищем в границах между соседними.
def find_soft(n, lo, hi):
    for i in range(lo + 1, hi):
        m = re.match(r'^(\d+)\.\s*(.{2,70})$', pv[i])
        if not m or int(m.group(1)) != n:
            continue
        if re.match(r'^(Состав|Технолог|Производственная)', m.group(2)):
            continue
        window = [x for x in pv[i + 1:i + 7] if x]
        if any(re.match(r'^(Состав|Производственная карта)', w) for w in window):
            return i
    return None
nums = sorted(strong)
for n in range(1, 47):
    if n in strong:
        continue
    lo = max([v for k, v in strong.items() if k < n], default=0)
    hi = min([v for k, v in strong.items() if k > n], default=len(pv))
    idx = find_soft(n, lo, hi)
    if idx is None:
        raise SystemExit(f'Секция {n} не найдена')
    strong[n] = idx
starts = sorted((i, n) for n, i in strong.items())
sections = {}
for idx, (row_i, n) in enumerate(starts):
    end = starts[idx + 1][0] if idx + 1 < len(starts) else len(pv)
    sections[n] = pv[row_i:end]

def split_items(text):
    """Пунктуационно-безопасное разбиение строки по запятым (не внутри скобок/кавычек)."""
    items, buf, depth = [], '', 0
    for ch in text:
        if ch in '(«':
            depth += 1
        elif ch in ')»':
            depth = max(0, depth - 1)
        if ch == ',' and depth == 0:
            items.append(buf.strip()); buf = ''
        else:
            buf += ch
    if buf.strip():
        items.append(buf.strip())
    return [x for x in items if x]

AMOUNT_RE = re.compile(r'^(.*?)\s+—\s+(.+?)\.?$')
TRAIL_AMOUNT_RE = re.compile(r'^(.{2,60}?)\s+(\d+(?:[.,]\d+)?)\s*(г|мл|л|кг|шт\.?|ч\.л|ст\.л)\b\.?\s*$')
def parse_group_line(line):
    """'Бисквит: Мука — 300 г, Сахар — 150 г' -> (группа, [ингредиенты]);
    инлайн-формат 'Меренга: белки 120 г' тоже разбирается."""
    m = re.match(r'^([^:]{2,60}?):\s*(.+)$', line)
    group, rest = (m.group(1).strip(), m.group(2).strip()) if m else ('', line.strip())
    ings = []
    for raw in split_items(rest):
        am = AMOUNT_RE.match(raw)
        if am and re.match(r'^\d', am.group(2)):
            ings.append({'name': am.group(1).strip().rstrip('.'), 'amount': am.group(2).strip().rstrip('.')})
            continue
        tr = TRAIL_AMOUNT_RE.match(raw)
        if tr:
            ings.append({'name': tr.group(1).strip().rstrip(','), 'amount': f'{tr.group(2)} {tr.group(3)}'})
            continue
        ings.append({'name': raw.rstrip('.'), 'amount': 'по вкусу'})
    return group, ings

TIME_RE = re.compile(r'(\d+(?:[.,]\d+)?)(?:\s*[–—-]\s*(\d+(?:[.,]\d+)?))?\s*(мин|минут|час|часа|часов|ч\b)')
def extract_minutes(text):
    best = 0
    for m in TIME_RE.finditer(text.lower()):
        a = float(m.group(1).replace(',', '.'))
        b = float(m.group(2).replace(',', '.')) if m.group(2) else None
        val = max(a, b) if b else a
        if m.group(3).startswith('час') or m.group(3) == 'ч':
            val *= 60
        best = max(best, int(val))
    return best if best > 0 else None

TEMP_RE = re.compile(r'(\d{2,3})\s*°\s*C', re.IGNORECASE)
def parse_steps(lines):
    steps = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        m = re.match(r'^(\d+)\.\s*(.+)$', line)
        if m:
            steps.append(m.group(2).strip())
        elif steps:
            steps[-1] += ' ' + line
        else:
            steps.append(line)
    out = []
    for i, text in enumerate(steps, 1):
        if len(steps) == 1:
            # компактный формат («Павлова») — режем на предложения
            parts = [p.strip() for p in re.split(r'(?<=[.!?])\s+(?=[А-ЯЁ])', text) if p.strip()]
            for j, p in enumerate(parts, 1):
                out.append({'n': j, 'text': p, 'minutes': extract_minutes(p),
                            'temperature_c': TEMP_RE.search(p) and int(TEMP_RE.search(p).group(1))})
        else:
            out.append({'n': i, 'text': text, 'minutes': extract_minutes(text),
                        'temperature_c': TEMP_RE.search(text) and int(TEMP_RE.search(text).group(1))})
    for s in out:
        if not s['minutes']:
            del s['minutes']
        if not s['temperature_c']:
            del s['temperature_c']
    return out

full = {}
for n, block in sections.items():
    comp_i = tech_i = None
    for j, line in enumerate(block):
        if comp_i is None and re.match(r'^Состав\s*:', line):
            comp_i = j
        if tech_i is None and re.match(r'^Технолог.*?:', line):
            tech_i = j
    intro_lines, comp_lines, tech_lines = [], [], []
    for j, line in enumerate(block):
        if j == 0 or not line:
            continue
        if comp_i is not None and comp_i <= j < (tech_i if tech_i is not None else len(block)):
            comp_lines.append(re.sub(r'^Состав\s*:\s*', '', line))
        elif tech_i is not None and j >= tech_i:
            tech_lines.append(re.sub(r'^Технолог.*?:\s*', '', line))
        elif comp_i is None and tech_i is None:
            intro_lines.append(line)
        elif comp_i is None:
            intro_lines.append(line)
    # интро = строки до «Производственная карта» без «Состав/Технолог»
    intro = ' '.join(l for l in intro_lines if not re.match(r'^Производственная карта', l)).strip()
    ingredients = []
    joined_comp = ' '.join(comp_lines)
    if comp_lines and all(':' in l for l in comp_lines if l.strip()):
        for line in comp_lines:
            if not line.strip():
                continue
            group, ings = parse_group_line(line)
            for ing in ings:
                ingredients.append({'name': f'{group}: {ing["name"]}' if group else ing['name'],
                                    'amount': ing['amount']})
    else:
        _, ings = parse_group_line(joined_comp)
        ingredients.extend(ings)
    full[n] = {'description': intro, 'ingredients': ingredients, 'steps': parse_steps(tech_lines)}

# ---------- 3. Разбор «упрощенный» (краткие составы для конструктора) ----------
u = sheets['упрощенный']
simple = {}
rec = None
state = None
for line in u:
    if line.startswith('Рекомендации по производственному процессу'):
        break
    if re.match(r'^\d+\.\s*', line):
        if rec is not None:
            simple[rec['n']] = rec
        m = re.match(r'^(\d+)\.\s*(.*)$', line)
        rec = {'n': int(m.group(1)), 'title': m.group(2).strip(), 'comp': '', 'tech': ''}
        state = 'title'
        continue
    if rec is None or not line:
        continue
    if re.match(r'^Состав\s*:', line):
        rec['comp'] = re.sub(r'^Состав\s*:\s*', '', line); state = 'comp'
    elif re.match(r'^Технология\s*:', line):
        rec['tech'] = re.sub(r'^Технология\s*:\s*', '', line); state = 'tech'
    else:
        if state == 'title':
            rec['title'] = (rec['title'] + ' ' + line).strip()
        elif state == 'comp':
            rec['comp'] = (rec['comp'] + ' ' + line).strip()
        elif state == 'tech':
            rec['tech'] = (rec['tech'] + ' ' + line).strip()
if rec is not None:
    simple[rec['n']] = rec

# ---------- 4. Аллергены по ключевым словам (словарь проекта: глютен/яйца/молоко/орехи/арахис/мёд) ----------
ALLERGEN_KW = [
    ('глютен', ['мука', 'печенье', 'савоярди', 'слоен', 'слоён', 'вафл', 'песочн', 'бисквит', 'брауни', 'сухар']),
    ('яйца', ['яйц', 'белок', 'желтк', 'меренга', 'курд']),
    ('молоко', ['молок', 'сливк', 'масло сливочн', 'сливочное масло', 'сыр', 'сметан', 'сгущен', 'сгущён',
                'маскарпоне', 'пломбир', 'пахта', 'кефир', 'йогурт', 'крем-чиз', 'творожн']),
    ('орехи', ['орех', 'миндал', 'фундук', 'пралине', 'фисташк', 'пекан', 'дакуаз']),
    ('арахис', ['арахис']),
    ('мёд', ['мёд', ' медов', 'медовые коржи']),
]
def allergens_from(texts):
    joined = ' ' + ' '.join(texts).lower() + ' '
    out = []
    for alg, kws in ALLERGEN_KW:
        if any(kw in joined for kw in kws):
            out.append(alg)
    return out

# ---------- 5. Сборка результата ----------
fillings, recipes = [], []
for n in range(1, 47):
    name = NAMES[n]
    short = simple.get(n, {}).get('comp', '').strip()
    f = full.get(n, {})
    comp_texts = [short] + [f'{i["name"]} {i["amount"]}' for i in f.get('ingredients', [])]
    fillings.append({
        'n': n, 'slug': slugify(n, name), 'name': name,
        'description': short or f.get('description', ''),
        'allergens': allergens_from(comp_texts),
    })
    recipes.append({
        'n': n,
        'id': f'c0000000-0000-4000-8000-{100 + n:012d}',
        'title': f'«{name}» — производственная карта',
        'description': f.get('description', ''),
        'ingredients': f.get('ingredients', []),
        'steps': f.get('steps', []),
        'allergens': allergens_from(comp_texts),
    })

# ---------- 6. Дополнения словаря конструктора из состава рецептур (base/soaking/coating/decor) ----------
extras = {
    'base': [
        {'slug': 'base-milk', 'name': 'Молочный бисквит', 'description': 'Ванильный бисквит на молоке и сливочном масле', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-joconde', 'name': 'Миндальный Джоконд', 'description': 'Бисквит на миндальной муке с белковой массой', 'allergens': ['глютен', 'яйцо', 'орехи']},
        {'slug': 'base-sourcream', 'name': 'Сметанный бисквит', 'description': 'Нежный бисквит на сметане', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-coffee', 'name': 'Кофейный бисквит', 'description': 'С остывшим эспрессо в тесте', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-orange-spice', 'name': 'Апельсиново-пряный бисквит', 'description': 'Цедра и сок апельсина, корица', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-poppy', 'name': 'Маковый бисквит', 'description': 'С запаренным маком в тесте', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-honey', 'name': 'Медовые коржи', 'description': 'Заварное медовое тесто (Медовик, Рыжик)', 'allergens': ['глютен', 'яйцо', 'молоко', 'мёд']},
        {'slug': 'base-puff', 'name': 'Слоёное бездрожжевое тесто', 'description': 'Для Наполеона и Мильфея, выпечка под прессом', 'allergens': ['глютен', 'молоко']},
        {'slug': 'base-sable', 'name': 'Песочная основа (сабле)', 'description': 'Масляная песочная корзинка или корж', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-brownie', 'name': 'Брауни-основа', 'description': 'Плотный влажный шоколадный пласт', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-choux', 'name': 'Заварное тесто (Карпатка)', 'description': 'Два пышных заварных пласта', 'allergens': ['глютен', 'яйцо', 'молоко']},
        {'slug': 'base-pistachio-dacquoise', 'name': 'Фисташковый дакуаз', 'description': 'Белковый бисквит на фисташковой муке', 'allergens': ['глютен', 'яйцо', 'орехи']},
        {'slug': 'base-meringue', 'name': 'Меренговая основа', 'description': 'Сушёная меренга (Десерт Павлова)', 'allergens': ['яйцо']},
    ],
    'soaking': [
        {'slug': 'soak-milk', 'name': 'Молочная пропитка', 'description': 'Молоко со сгущённым молоком', 'allergens': ['молоко']},
        {'slug': 'soak-vanilla', 'name': 'Ванильный сироп', 'description': 'Сахарный сироп с ванилью', 'allergens': []},
        {'slug': 'soak-coffee', 'name': 'Кофейная пропитка', 'description': 'Эспрессо + сахарный сироп 1:1', 'allergens': []},
        {'slug': 'soak-caramel', 'name': 'Карамельная пропитка', 'description': 'Сахарный сироп с домашней карамелью', 'allergens': ['молоко']},
        {'slug': 'soak-almond', 'name': 'Миндальная пропитка', 'description': 'Сироп с миндальным экстрактом (или амаретто)', 'allergens': ['орехи']},
        {'slug': 'soak-cherry', 'name': 'Вишнёвая пропитка', 'description': 'Вишнёвый сок (или ликёр) + сироп 1:1', 'allergens': []},
        {'slug': 'soak-berry', 'name': 'Ягодная пропитка', 'description': 'Сахарный сироп с ягодным пюре', 'allergens': []},
        {'slug': 'soak-three-milks', 'name': 'Пропитка «Три молока»', 'description': 'Сгущённое молоко + сливки + молоко', 'allergens': ['молоко']},
        {'slug': 'soak-chocolate', 'name': 'Шоколадная пропитка', 'description': 'Шоколадный сироп', 'allergens': ['молоко']},
    ],
    'coating': [
        {'slug': 'coat-velour', 'name': 'Бархатный велюр', 'description': 'Напыление из шоколада и какао-масла', 'allergens': ['молоко']},
        {'slug': 'coat-italian-meringue', 'name': 'Итальянская меренга', 'description': 'Белок с сиропом 121°C, обжиг горелкой', 'allergens': ['яйцо']},
        {'slug': 'coat-chocolate-glaze', 'name': 'Шоколадная глазурь', 'description': 'Классическое шоколадное покрытие', 'allergens': ['молоко']},
    ],
    'decor': [
        {'slug': 'decor-berries', 'name': 'Свежие ягоды', 'description': 'Клубника, малина, черника, ежевика', 'allergens': []},
        {'slug': 'decor-choco-shavings', 'name': 'Шоколадная стружка', 'description': 'Тёмный, молочный или белый шоколад', 'allergens': ['молоко']},
        {'slug': 'decor-nut', 'name': 'Миндальные лепестки / ореховая крошка', 'description': 'Поджаренные орехи для обсыпки', 'allergens': ['орехи']},
        {'slug': 'decor-coconut', 'name': 'Кокосовая стружка', 'description': 'Декор для Рафаэлло и муссовых тортов', 'allergens': []},
    ],
}

os.makedirs(os.path.dirname(OUT), exist_ok=True)
result = {'generated_from': 'Начинки.xlsx (листы: Начинки, упрощенный, Полный вариант)',
          'fillings': fillings, 'recipes': recipes, 'extras': extras}
with open(OUT, 'w', encoding='utf-8') as fh:
    json.dump(result, fh, ensure_ascii=False, indent=1)

# ---------- 7. Контроль ----------
print(f'fillings: {len(fillings)}, recipes: {len(recipes)}')
empty_ing = [r['n'] for r in recipes if not r['ingredients']]
empty_steps = [r['n'] for r in recipes if not r['steps']]
print('без ингредиентов:', empty_ing or 'нет')
print('без шагов:', empty_steps or 'нет')
empty_desc = [f['n'] for f in fillings if not f['description']]
print('без описания начинки:', empty_desc or 'нет')
for r in recipes[:2] + recipes[36:37]:
    print('---', r['n'], r['title'])
    for i in r['ingredients'][:4]:
        print('   ing:', i['name'], '|', i['amount'])
    for s in r['steps'][:3]:
        print('   step:', s['n'], s['text'][:70], '| мин:', s.get('minutes'), '| t:', s.get('temperature_c'))
    print('   allergens:', r['allergens'])

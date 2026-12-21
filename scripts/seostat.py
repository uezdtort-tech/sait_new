#!/usr/bin/env python3
# Этап 3 (статические страницы): уникальные честные description + canonical через buildSeoMetadata.
# Для приватных/личных страниц добавляется robots:'noindex' (второй рубеж после robots.txt).
from pathlib import Path
import re

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []

# (маршрут, файл, старый metadata-литерал, title, description, robots)
PAGES = [
    ('/about', 'src/app/about/page.tsx', "export const metadata = { title: 'О платформе' };",
     'О платформе',
     'Как устроена Conditera: опишите желание своими словами — платформа подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ. Прямые заказы и честные условия.'),
    ('/delivery', 'src/app/delivery/page.tsx', "export const metadata = { title: 'Доставка' };",
     'Доставка',
     'Передача заказа на Conditera: сроки изготовления у каждого предложения, самовывоз у кондитера или доставка — условия фиксируются с исполнителем до оплаты.'),
    ('/payment', 'src/app/payment/page.tsx', "export const metadata = { title: 'Оплата' };",
     'Оплата',
     'Расчёты на Conditera: прямой расчёт с кондитером после подтверждения выполнения заказа — платформа не удерживает средства и не принимает предоплату.'),
    ('/loyalty', 'src/app/loyalty/page.tsx', "export const metadata = { title: 'Бонусная программа' };",
     'Бонусная программа',
     'Бонусная программа Conditera: бонусы покупателям за заказы и подтверждённые отзывы, выгоды при повторных обращениях к кондитерам платформы.'),
    ('/support', 'src/app/support/page.tsx', "export const metadata = { title: 'Поддержка' };",
     'Поддержка',
     'Поддержка Conditera: помощь покупателям и кондитерам — вопросы по заказам, заявкам, спорам и работе платформы.'),
    ('/privacy', 'src/app/privacy/page.tsx', "export const metadata = { title: 'Конфиденциальность' };",
     'Конфиденциальность',
     'Политика конфиденциальности Conditera: какие данные собирает платформа, как они используются и защищаются.'),
    ('/terms', 'src/app/terms/page.tsx', "export const metadata = { title: 'Правила платформы' };",
     'Правила платформы',
     'Правила Conditera: роли участников (покупатели, кондитеры, мастерские, поставщики), порядок заказов, расчётов и разрешения споров.'),
    ('/faq', 'src/app/faq/page.tsx', "export const metadata = { title: 'FAQ — Conditera' };",
     'FAQ — частые вопросы',
     'Частые вопросы о Conditera: как описать желание и заказать торт, как выбрать кондитера, как проходит согласование цены, оплата и решение споров.'),
    ('/reviews', 'src/app/reviews/page.tsx', "export const metadata = { title: 'Отзывы — Conditera' };",
     'Отзывы',
     'Отзывы покупателей о кондитерах Conditera — только подтверждённые отзывы после реальных заказов, без искусственных рейтингов.'),
    ('/partners', 'src/app/partners/page.tsx', "export const metadata = { title: 'Партнёрам и бизнесу — Conditera' };",
     'Партнёрам и бизнесу',
     'Conditera для бизнеса: сладкие столы и корпоративные подарки от кондитеров платформы, партнёрская программа для организаций.'),
    ('/for-confectioners', 'src/app/for-confectioners/page.tsx', "export const metadata = { title: 'Профессионалам — Conditera' };",
     'Профессионалам',
     'Conditera для кондитеров и мастерских: витрина с каталогом, заявки из панели желания и конструктора, панель производства, прямой расчёт с покупателем.'),
    ('/conditers', 'src/app/conditers/page.tsx', "export const metadata = { title: 'Кондитеры' };",
     'Кондитеры',
     'Кондитеры и мастерские Conditera: витрины с реальными изделиями, подтверждёнными отзывами и рейтингами — выбирайте исполнителя по фактам.'),
    ('/recipes', 'src/app/recipes/page.tsx', "export const metadata = { title: 'Маркетплейс рецептов' };",
     'Рецепты',
     'Авторские рецепты кондитеров Conditera: полный состав и технология с шагами — доступ к детали раскрывается после покупки рецепта.'),
    ('/constructor', 'src/app/constructor/page.tsx',
     "export const metadata = { title: 'Конструктор торта', description: 'Cake Builder: соберите структурированное пожелание — кондитеры пришлют предложения с точной ценой и составом.' };",
     'Конструктор торта',
     'Cake Builder: соберите структурированное пожелание — параметры торта, бюджет и срок. Кондитеры пришлют предложения с точной ценой и составом, вы выберете лучшее.'),
    ('/wish', 'src/app/wish/page.tsx', "export const metadata = { title: 'Опишите желание' };",
     'Опишите желание',
     'Опишите, что хотите получить, своими словами — Conditera подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ через конструктор.'),
]

# Личные/служебные страницы: noindex (robots.txt их также закрывает)
PRIVATE = [
    ('/login', 'src/app/login/page.tsx'),
    ('/register', 'src/app/register/page.tsx'),
    ('/forgot', 'src/app/forgot/page.tsx'),
    ('/reset', 'src/app/reset/page.tsx'),
    ('/checkout', 'src/app/checkout/page.tsx'),
    ('/workshop', 'src/app/workshop/page.tsx'),
    ('/my-projects', 'src/app/my-projects/page.tsx'),
    ('/admin', 'src/app/admin/page.tsx'),
]

for route, rel, old, title, desc in PAGES:
    p = ROOT / rel
    s = p.read_text(encoding='utf-8')
    if "buildSeoMetadata" in s:
        PATCHED.append(rel + ' (skip, уже применён)')
        continue
    assert old in s, f'{rel}: metadata not found'
    s = s.replace(old, f"export const metadata = buildSeoMetadata({{ title: '{title}', description: '{desc}', path: '{route}' }});", 1)
    # импорт buildSeoMetadata — после первой строки import
    if "from '@/lib/seo'" not in s:
        m = re.search(r"^import .*?;\n", s, re.M)
        ins = "import { buildSeoMetadata } from '@/lib/seo';\n"
        s = s[:m.end()] + ins + s[m.end():] if m else ins + s
    p.write_text(s, encoding='utf-8')
    PATCHED.append(rel)

for route, rel in PRIVATE:
    p = ROOT / rel
    s = p.read_text(encoding='utf-8')
    if "buildSeoMetadata" in s:
        PATCHED.append(rel + ' (skip, уже применён)')
        continue
    m = re.search(r"^import .*?;\n", s, re.M)
    ins = "import { buildSeoMetadata } from '@/lib/seo';\n"
    s = s[:m.end()] + ins + s[m.end():] if m else ins + s
    meta_re = re.search(r"export const metadata = \{[^}]*\};", s)
    if meta_re:
        s = s.replace(meta_re.group(0),
            f"export const metadata = buildSeoMetadata({{ title: '{route.lstrip('/').capitalize()}', description: 'Личный раздел платформы Conditera.', path: '{route}', robots: 'noindex' }});", 1)
    else:
        s = s.replace("\nexport default", f"\nexport const metadata = buildSeoMetadata({{ title: '{route.lstrip('/').capitalize()}', description: 'Личный раздел платформы Conditera.', path: '{route}', robots: 'noindex' }});\n\nexport default", 1)
    p.write_text(s, encoding='utf-8')
    PATCHED.append(rel)

print('OK:', len(PATCHED))
for f in PATCHED:
    print(' -', f)

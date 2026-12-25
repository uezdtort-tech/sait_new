#!/usr/bin/env python3
# Сборка самодостаточной страницы предпросмотра редизайна Conditera.
# Скриншоты из download/preview/*.png → JPEG (сжатие) → base64 → один HTML в download/.
import base64
import io
import os
from PIL import Image

PREVIEW = '/home/z/my-project/download/preview'
OUT = '/home/z/my-project/download/conditera-preview.html'

# (файл, заголовок, подпись, класс ширины)
SHOTS = [
    ('01-home.png', 'Главная', 'Hero-карусель с фото справа, категории-иконки, «Популярное» с бейджами Хит/Новинка, trust-ряд, промо-баннер и футер с подпиской.', 'wide'),
    ('02-catalog.png', 'Каталог', 'Сайдбар-фильтры: категории со счётчиками, цена, кондитер, рейтинг, начинка, особенности (аллергены), сортировка.', 'wide'),
    ('03-product.png', 'Страница товара', 'Галерея, антиква-заголовок, рейтинг, мета-чипы, степпер + «В корзину» + избранное, табы Описание / Состав / Отзывы.', 'wide'),
    ('04-conditers.png', 'Кондитеры', 'Список исполнителей платформы с подтверждёнными рейтингами и количеством изделий.', 'wide'),
    ('05-conditer-profile.png', 'Витрина кондитера', 'Баннер с фото, аватар-инициал, статистика, каталог исполнителя.', 'wide'),
    ('06-checkout.png', 'Корзина / оформление', 'Позиции со степперами и мини-фото, сводка «Товары / Доставка / Всего», чипы способа прямого расчёта (СБП).', 'wide'),
    ('07-cabinet.png', 'Личный кабинет покупателя', 'Вход демо-клиентом: заказы со статусами «Завершён», кнопка «Оставить отзыв», бонусные баллы.', 'wide'),
    ('08-assistant.png', 'AI-помощник', 'Чат-помощник на RAG-индексе базы знаний (7 документов).', 'wide'),
    ('09-mobile-home.png', 'Главная · 375px', 'Мобильная адаптация: компактная шапка, hero в одну колонку, скролл-навигация.', 'narrow'),
    ('10-mobile-catalog.png', 'Каталог · 375px', 'Фильтры и карточки на узком экране.', 'narrow'),
    ('11-conditer-form.png', 'Форма карточки кондитера', 'Загрузка до 6 фото (первое — главное, превью с кнопками «Главным»/«Убрать»), чекбоксы аллергенов и сахарозаменителей — всё опционально.', 'wide'),
    ('12-new-product-gallery.png', 'Карточка: галерея в действии', 'Главное фото заменено кликом по 3-й миниатюре; первая помечена «главное»; чипы «аллергены» и «сахарозаменители».', 'wide'),
    ('13-medovik-gallery.png', 'Медовик: 5 фото', 'Демо-товар: реальное фото + 4 рендера, переключение миниатюр кликом.', 'wide'),
    ('14-auth-modal.png', 'Модальное окно входа', 'Вкладки Вход / Регистрация / Восстановление, кнопки Яндекс / VK / Google с честной отметкой «не настроено», вход по email с ролевым редиректом.', 'wide'),
    ('15-auth-recovery.png', 'Восстановление пароля', 'Одноразовый токен в auth.users (1 час), смена пароля без SMTP в dev-среде, после смены все сессии завершаются.', 'wide'),
    ('16-oauth-provider.png', 'Вход через Яндекс-ID выполнен', 'Сквозная проверка OAuth: новый аккаунт создан из идентичности провайдера, роль client, приветственный бонус начислен. В e2e проверены VK (PKCE), Google (nonce), повторный вход и отказ автосвязки email.', 'wide'),
]

def to_jpeg_b64(path: str, quality: int = 82, max_width: int = 1100) -> str:
    im = Image.open(path).convert('RGB')
    if im.width > max_width:
        ratio = max_width / im.width
        im = im.resize((max_width, int(im.height * ratio)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=quality, optimize=True)
    return base64.b64encode(buf.getvalue()).decode('ascii'), im.size

cards = []
total_kb = 0
for fname, title, caption, width_class in SHOTS:
    b64, size = to_jpeg_b64(os.path.join(PREVIEW, fname))
    total_kb += len(b64) * 3 // 4 // 1024
    cards.append(f'''
    <figure class="card {width_class}">
      <figcaption>
        <span class="num">{fname.split('.')[0]}</span>
        <span class="ttl">{title}</span>
        <span class="cap">{caption}</span>
        <span class="dim">скриншот {size[0]}×{size[1]}</span>
      </figcaption>
      <div class="frame"><img src="data:image/jpeg;base64,{b64}" alt="{title}" loading="lazy"></div>
    </figure>''')

html = '''<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Conditera — предпросмотр редизайна</title>
<style>
  :root {
    --milk: #FAF7F2; --graphite: #292725; --berry: #A52E50;
    --powder: #EAD9D9; --warmgray: #9C9580; --line: #EFE7DF;
  }
  * { box-sizing: border-box; margin: 0; }
  body { background: var(--milk); color: var(--graphite);
         font: 16px/1.55 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: clamp(16px, 4vw, 40px); }
  header.hero { text-align: center; padding: clamp(24px, 5vw, 56px) 0 clamp(16px, 3vw, 32px); }
  .heart { color: var(--berry); font-size: clamp(28px, 5vw, 40px); }
  h1 { font-size: clamp(1.7rem, 5vw, 2.8rem); line-height: 1.15; margin-top: 6px; }
  .sub { color: var(--graphite); opacity: .75; max-width: 720px; margin: 14px auto 0;
         font-size: clamp(.95rem, 2.5vw, 1.05rem); }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; margin-top: 18px; }
  .chip { background: #fff; border: 1px solid var(--line); border-radius: 999px;
          padding: 6px 14px; font-size: clamp(.75rem, 2vw, .85rem); color: var(--warmgray); }
  .chip b { color: var(--berry); }
  .grid { display: grid; grid-template-columns: 1fr; gap: clamp(18px, 3vw, 30px); margin-top: clamp(20px, 4vw, 36px); }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 18px;
          overflow: hidden; box-shadow: 0 6px 24px rgba(41,39,37,.06); }
  figcaption { padding: 16px 20px 14px; display: grid; gap: 4px; }
  .num { font-size: .75rem; font-weight: 700; letter-spacing: .12em; color: var(--berry); text-transform: uppercase; }
  .ttl { font-size: clamp(1.05rem, 3vw, 1.3rem); font-weight: 700; }
  .cap { font-size: clamp(.82rem, 2.2vw, .92rem); color: var(--graphite); opacity: .72; }
  .dim { font-size: .72rem; color: var(--warmgray); }
  .frame { border-top: 1px solid var(--line); background: var(--milk); }
  .frame img { display: block; width: 100%; height: auto; }
  .narrow { justify-self: center; width: min(420px, 100%); }
  .pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr)); gap: clamp(18px, 3vw, 30px); }
  footer { text-align: center; color: var(--warmgray); font-size: .8rem;
           padding: clamp(24px, 5vw, 44px) 0; }
  footer b { color: var(--graphite); }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <div class="heart">&#10084;</div>
    <h1>Conditera — предпросмотр редизайна</h1>
    <p class="sub">Статический предпросмотр работающего приложения (Next.js) по референсам «Conditera CAKE STUDIO»:
       молочный фон #FAF7F2, ягодный #A52E50, антиква Playfair Display для заголовков, Manrope для текста.</p>
    <div class="chips">
      <span class="chip"><b>16</b> экранов</span>
      <span class="chip">desktop <b>1440px</b></span>
      <span class="chip">mobile <b>375px</b></span>
      <span class="chip">снято <b>15.12.2026</b></span>
    </div>
  </header>
  __CARDS__
  <footer>
    Предпросмотр снят с живого приложения: <b>conditera</b> · Next.js 16.5 · PostgreSQL 17.6 + pgvector.
    Демо-вход покупателя: client@conditera.ru (пароль в README проекта). Скриншоты также доступны отдельными файлами в download/preview/.
  </footer>
</div>
</body>
</html>'''

html = html.replace('__CARDS__', '\n'.join(cards))
with open(OUT, 'w', encoding='utf-8') as f:
    f.write(html)
print(f'[preview] {OUT}: {os.path.getsize(OUT) // 1024} KB, карточек: {len(cards)}, фото всего ~{total_kb} KB')

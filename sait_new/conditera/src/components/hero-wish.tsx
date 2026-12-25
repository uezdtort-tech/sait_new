'use client';

// Первый экран: мини-панель желания (основополагающий принцип платформы — человек описывает
// потребность своими словами, система организует путь). Текст обязателен; бюджет, дата и город —
// опциональные детали (раскрываются по «Указать детали»), фото-референс прикладывается на следующем
// шаге в полной панели /wish. Запрос передаётся в /wish, где работает реальный подбор (§5.2 ТЗ UI).
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Sparkles, Wand2, SlidersHorizontal, CalendarDays, Wallet, MapPin, Camera } from 'lucide-react';

const EXAMPLES = [
  'Торт на день рождения ребёнка, на 12 человек, в стиле космос, к субботе',
  'Свадебный двухъярусный торт на 40 гостей, без мастики',
  'Мастер-класс по капкейкам для команды, 15 человек',
  'Бенто-торт на день рождения, бюджет до 2 000 ₽',
];

export function HeroWish() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [details, setDetails] = useState(false);
  const [budget, setBudget] = useState('');
  const [date, setDate] = useState('');
  const [city, setCity] = useState('');

  function go(query?: string) {
    const t = (query ?? text).trim();
    if (!t && !date && !budget) {
      // Пустой запрос: ведём в полную панель желания, а не в каталог (не маскируем поле поиска)
      router.push('/wish');
      return;
    }
    const sp = new URLSearchParams();
    if (t) sp.set('text', t.slice(0, 300));
    if (budget.trim()) sp.set('budget', budget.trim().slice(0, 20));
    if (date) sp.set('date', date);
    if (city.trim()) sp.set('city', city.trim().slice(0, 60));
    router.push(`/wish?${sp.toString()}`);
  }

  return (
    <div className="w-full max-w-xl">
      <p className="inline-flex items-center gap-2 rounded-full bg-berry-tint px-3 py-1 text-xs font-semibold text-berry-deep">
        <Sparkles className="h-3.5 w-3.5" aria-hidden /> Маркетплейс от частных кондитеров и мастерских
      </p>
      <h1 className="mt-3 font-display text-3xl font-semibold leading-tight text-graphite sm:text-4xl lg:text-[2.75rem]">
        Опишите, что вы хотите — <span className="text-berry">кондитеры создадут</span>
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-graphite-soft sm:text-base">
        Торты, десерты и праздничные услуги от проверенных исполнителей. Не нужно разбираться в категориях
        и искать мастера вручную: напишите задачу своими словами — подберём готовые изделия, услуги или
        организуем индивидуальный заказ.
      </p>

      <form
        className="mt-5 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => { e.preventDefault(); go(); }}
        role="search"
        aria-label="Описание желания"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Например: торт на день рождения ребёнка, на 12 человек, к субботе"
          aria-label="Что вы хотите заказать"
          className="input-base flex-1 !rounded-2xl py-3"
          maxLength={300}
        />
        <button type="submit" className="btn-primary flex items-center justify-center gap-2 !rounded-2xl px-6 py-3">
          <Wand2 className="h-4 w-4" aria-hidden /> Подобрать
        </button>
      </form>

      {/* Опциональные детали: не обязательны (§5.2), но помогают точному подбору */}
      <div className="mt-2">
        <button
          type="button"
          onClick={() => setDetails((v) => !v)}
          aria-expanded={details}
          aria-controls="hero-details"
          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-xs font-medium text-graphite-soft transition hover:border-berry/40 hover:text-berry"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> {details ? 'Скрыть детали' : 'Указать бюджет, дату, город'}
        </button>
        {details && (
          <div id="hero-details" className="mt-2 grid gap-2 rounded-2xl border border-line bg-card p-3 sm:grid-cols-3 grid-cols-1">
            <label className="text-xs text-warmgray">
              <span className="inline-flex items-center gap-1"><Wallet className="h-3.5 w-3.5" aria-hidden /> Бюджет, ₽</span>
              <input
                value={budget}
                onChange={(e) => setBudget(e.target.value.replace(/[^\d\s]/g, ''))}
                inputMode="numeric"
                placeholder="5 000"
                aria-label="Бюджет в рублях"
                className="input-base mt-1 !rounded-xl py-2"
              />
            </label>
            <label className="text-xs text-warmgray">
              <span className="inline-flex items-center gap-1"><CalendarDays className="h-3.5 w-3.5" aria-hidden /> Дата события</span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                aria-label="Дата события"
                className="input-base mt-1 !rounded-xl py-2"
              />
            </label>
            <label className="text-xs text-warmgray">
              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" aria-hidden /> Город</span>
              <input
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Тула"
                aria-label="Город"
                className="input-base mt-1 !rounded-xl py-2"
                maxLength={60}
              />
            </label>
          </div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-2" aria-label="Примеры запросов">
        {EXAMPLES.slice(0, 3).map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => go(ex)}
            className="rounded-full border border-line bg-card px-3 py-1.5 text-xs text-graphite-soft transition hover:border-berry/40 hover:text-berry"
          >
            {ex.length > 44 ? `${ex.slice(0, 44)}…` : ex}
          </button>
        ))}
      </div>

      <p className="mt-4 text-xs text-warmgray">
        <span className="inline-flex items-center gap-1"><Camera className="h-3.5 w-3.5" aria-hidden /> Фото-пример можно приложить на следующем шаге.</span>
        {' '}Или сразу: <Link href="/catalog" className="link-action">смотреть каталог</Link>
        {' · '}
        <Link href="/constructor" className="link-action">собрать торт в конструкторе</Link>
        {' · '}
        <Link href="/assistant" className="link-action">помощь AI-ассистента</Link>
      </p>
    </div>
  );
}

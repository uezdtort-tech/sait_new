'use client';

// Главный экран: позиционирование + основное поле свободного запроса (основополагающий принцип:
// человек описывает потребность своими словами, система организует путь).
// Запрос передаётся в панель желания (/wish), где работает подбор и уточнение деталей.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Sparkles, Wand2 } from 'lucide-react';

const EXAMPLES = [
  'Торт на день рождения ребёнка, на 12 человек, в стиле космос, к субботе',
  'Свадебный двухъярусный торт на 40 гостей, без мастики',
  'Мастер-класс по капкейкам для команды, 15 человек',
  'Бенто-торт на день рождения, бюджет до 2 000 ₽',
];

export function HeroWish() {
  const router = useRouter();
  const [text, setText] = useState('');

  function go(query?: string) {
    const t = (query ?? text).trim();
    router.push(t ? `/wish?text=${encodeURIComponent(t)}` : '/wish');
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
        Или сразу: <Link href="/catalog" className="link-action">смотреть каталог</Link>
        {' · '}
        <Link href="/constructor" className="link-action">собрать торт в конструкторе</Link>
        {' · '}
        <Link href="/assistant" className="link-action">помощь AI-ассистента</Link>
      </p>
    </div>
  );
}

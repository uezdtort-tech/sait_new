import Link from 'next/link';

/*
  BrandLogo — единый источник фирменного знака Conditera (шапка и футер собирают
  одну и ту же композицию: сердце + антиква «Conditera» + подпись «Cake Studios»).

  variant — цвета под фон (определяются централизованно, здесь):
    light — светлый фон шапки: ягодный знак и надпись (токены text-berry),
            приглушённая подпись text-warmgray;
    dark  — тёмный шоколадный фон футера: кремовая надпись #F3EADC,
            контрастное сердце #E3809E, подпись #A79B8A.
  size — согласованный масштаб (md — базовый для шапки и футера; sm — компактные
    контексты). Правило адаптивного размера одно и применяется в обеих зонах.
  tagline — видимость подписи: adaptive (скрыта < sm — осознанное решение для
    компактной горизонтальной шапки на мобильных), always (бренд-блок футера,
    где есть место). Правило реализовано здесь, а не в Header/Footer.
  as — «link» (ссылка на главную с aria-label) или «static» (обычный элемент).
  className — только внешнее позиционирование в контейнере; внутренние правила
    композиции (геометрия сердца, типографика, интервалы) не переопределяются.
*/
export function BrandLogo({
  variant = 'light',
  size = 'md',
  tagline = 'adaptive',
  as = 'static',
  className = '',
}: {
  variant?: 'light' | 'dark';
  size?: 'md' | 'sm';
  tagline?: 'adaptive' | 'always';
  as?: 'link' | 'static';
  className?: string;
}) {
  const palette =
    variant === 'dark'
      ? { heart: '#E3809E', word: 'text-[#F3EADC]', sub: 'text-[#A79B8A]' }
      : { heart: '#A52E50', word: 'text-berry', sub: 'text-warmgray' };
  /* Сердце — литеральный клубничный цвет, зафиксированный атрибутами SVG
     (fill/stroke), а не currentColor: цвет знака не наследуется и не меняется
     от состояния родителя (hover/focus/тема/анимации), ТЗ §4.1. */
  const scale =
    size === 'sm'
      ? { mark: 'h-3.5 w-3.5', word: 'text-base', sub: 'text-[8px] tracking-[0.35em] pl-[0.35em]' }
      : { mark: 'h-4 w-4', word: 'text-xl sm:text-2xl', sub: 'text-[9px] tracking-[0.35em] pl-[0.35em]' };

  const inner = (
    <>
      {/* Сердце: точная геометрия lucide-react Heart (path сохранён без изменений) */}
      <svg
        viewBox="0 0 24 24"
        fill={palette.heart}
        stroke={palette.heart}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={`${scale.mark} -mb-0.5`}
      >
        <path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5" />
      </svg>
      <span className={`font-display ${scale.word} font-semibold ${palette.word}`}>Conditera</span>
      <span className={`${scale.sub} font-semibold uppercase ${palette.sub} ${tagline === 'always' ? 'block' : 'hidden sm:block'}`}>
        Cake Studios
      </span>
    </>
  );

  // Единая внутренняя композиция: строгая центральная ось — центр сердца, центр
  // надписи и центр подписи лежат на одной вертикали в обеих зонах. w-fit держит
  // блок по ширине контента (положение блока в сетке футера определяется снаружи).
  // pl-[0.35em] у подписи добавляет слева тот же трекинг, что хвостом висит справа
  // (letter-spacing после последней буквы) — блок становится симметричным и его
  // геометрический центр совпадает с визуальным центром «CAKE STUDIOS» (измерено:
  // -mr-вариант оставлял смещение 1.6px, pl-вариант — <0.2px).
  const composition = 'flex w-fit flex-col items-center leading-none';
  return as === 'link' ? (
    <Link href="/" aria-label="Conditera — на главную" className={`${composition} ${className}`}>
      {inner}
    </Link>
  ) : (
    <div className={`${composition} ${className}`}>{inner}</div>
  );
}

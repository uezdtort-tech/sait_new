'use client';

import { useState } from 'react';

// Табы карточки товара по референсу: Описание / Состав / Отзывы
export function ProductTabs({ tabs }: { tabs: { id: string; label: string; content: React.ReactNode }[] }) {
  const [active, setActive] = useState(tabs[0]?.id ?? '');
  const current = tabs.find((t) => t.id === active) ?? tabs[0];

  return (
    <div>
      <div role="tablist" aria-label="Информация о товаре" className="flex gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={active === t.id}
            onClick={() => setActive(t.id)}
            className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition ${active === t.id ? 'border-berry text-berry' : 'border-transparent text-graphite-soft hover:text-graphite'}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="pt-4 text-sm leading-relaxed text-graphite-soft">
        {current?.content}
      </div>
    </div>
  );
}

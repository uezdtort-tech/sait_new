'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Search } from 'lucide-react';

// Строка поиска: intent-поиск (ТЗ 3.4) — сервер интерпретирует текстовый запрос по параметрам
export function SearchInput({ initialQuery = '' }: { initialQuery?: string }) {
  const router = useRouter();
  const [q, setQ] = useState(initialQuery);
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(q.trim() ? `/catalog?q=${encodeURIComponent(q.trim())}` : '/catalog');
      }}
      className="flex w-full max-w-xl items-center gap-2 rounded-xl border border-line bg-white p-1.5 shadow-sm"
    >
      <Search className="ml-2 h-5 w-5 text-warmgray" aria-hidden />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Например: торт без орехов на 12 человек к субботе"
        aria-label="Поиск изделий и исполнителей"
        className="w-full bg-transparent text-sm text-graphite outline-none placeholder:text-warmgray"
      />
      <button type="submit" className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">
        Найти
      </button>
    </form>
  );
}

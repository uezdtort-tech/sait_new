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
      className="flex w-full max-w-xl items-center gap-2 rounded-xl border border-cream-300 bg-white p-1.5 shadow-sm"
    >
      <Search className="ml-2 h-5 w-5 text-graphite-400" aria-hidden />
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Например: торт без орехов на 12 человек к субботе"
        aria-label="Поиск изделий и исполнителей"
        className="w-full bg-transparent text-sm text-graphite-800 outline-none placeholder:text-graphite-400"
      />
      <button type="submit" className="rounded-lg bg-berry-600 px-4 py-2 text-sm font-medium text-white hover:bg-berry-700 touch-target">
        Найти
      </button>
    </form>
  );
}

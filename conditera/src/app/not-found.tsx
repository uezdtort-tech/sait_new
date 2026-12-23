import Link from 'next/link';
import { Heart, Wand2, Search } from 'lucide-react';

// Брендированная 404: объясняем, где человек, и даём понятные маршруты назад (ТЗ §19)
export default function NotFound() {
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-4 py-20 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-3xl bg-berry-tint">
        <Heart className="h-8 w-8 fill-berry text-berry" aria-hidden />
      </span>
      <h1 className="mt-5 font-display text-3xl font-semibold text-graphite">Такой страницы нет</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-graphite-soft">
        Возможно, изделие было снято с витрины или ссылка устарела. Опишите желание своими словами —
        подберём актуальные предложения, или посмотрите каталог.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Link href="/wish" className="btn-primary inline-flex items-center gap-2 px-5"><Wand2 className="h-4 w-4" aria-hidden /> Описать желание</Link>
        <Link href="/catalog" className="inline-flex items-center gap-2 rounded-xl border border-berry px-5 py-2.5 font-medium text-berry-deep hover:bg-berry-tint"><Search className="h-4 w-4" aria-hidden /> В каталог</Link>
        <Link href="/" className="inline-flex items-center rounded-xl border border-line px-5 py-2.5 font-medium text-graphite hover:bg-milk-deep">На главную</Link>
      </div>
    </div>
  );
}

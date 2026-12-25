import Link from 'next/link';
import { BookOpen, Clock3, UtensilsCrossed, Users } from 'lucide-react';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Блог и истории мастеров', description: 'Блог Conditera: истории кондитеров, разборы заказов, бизнес-советы самозанятым и тренды сладких подарков. Раздел готовится — рецепты уже работают.', path: '/blog' });

/* Блог и истории мастеров — направление развития (ТЗ §9-§10). В старой витрине был блог
   с 9 статьями, но тексты статей были доступны только внутри старого приложения (JS-навигация,
   отдельные адреса статей в SSR не находились), переносить их выборочно нельзя без риска
   исказить авторский текст. Раздел открывается честной страницей направления с рубриками
   старого блога; рецепты уже работают как отдельный маркетплейс-раздел. */
const RUBRICS = [
  { title: 'Бизнес', text: 'Как кондитеру расти на платформе: ценообразование, работа с заявками, стабильные заказы.' },
  { title: 'Кейсы', text: 'Истории заказов от описания желания до передачи изделия — с реальными уроками исполнителей.' },
  { title: 'Советы', text: 'Как описать желание так, чтобы получить точные предложения; как выбрать исполнителя.' },
  { title: 'Тренды', text: 'Сладкие подарки и форматы праздников, которые выбирают покупатели платформы.' },
];

export default function BlogPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-graphite">Блог и истории мастеров</h1>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
          <Clock3 className="h-3.5 w-3.5" aria-hidden /> В развитии
        </span>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-graphite-soft">
        Мы готовим публикации о кондитерах платформы и о том, как устроена работа с заказами:
        интервью исполнителей, разборы реальных заказов, практичные советы покупателям и мастерам.
        Первые материалы появятся вместе с историями мастеров витрины — без выдуманных историй и
        цифр, только реальный опыт участников платформы.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 grid-cols-1">
        {RUBRICS.map((r) => (
          <div key={r.title} className="card p-5">
            <p className="flex items-center gap-2 font-semibold text-graphite"><BookOpen className="h-5 w-5 text-berry" aria-hidden /> {r.title}</p>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">{r.text}</p>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 grid-cols-1">
        <div className="rounded-2xl bg-powder-soft p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><UtensilsCrossed className="h-5 w-5 text-berry" aria-hidden /> Рецепты работают уже сейчас</p>
          <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
            Маркетплейс рецептов открыт: кондитеры публикуют проверенные рецепты, покупатели
            покупают и готовят сами.
          </p>
          <Link href="/recipes" className="link-action mt-3 inline-block">Открыть рецепты →</Link>
        </div>
        <div className="rounded-2xl bg-powder-soft p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><Users className="h-5 w-5 text-berry" aria-hidden /> Кондитерам: предложить историю</p>
          <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
            Расскажите о своём пути и первых заказах на платформе — лучший материал для блога.
            Напишите в поддержку, и мы подготовим публикацию вместе с вами.
          </p>
          <Link href="/support" className="link-action mt-3 inline-block">Написать в поддержку →</Link>
        </div>
      </div>
    </div>
  );
}

import Link from 'next/link';
import { BadgePercent, Clock3, Sparkles, Megaphone } from 'lucide-react';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Акции и специальные предложения', description: 'Акции кондитеров Conditera: скидки на готовые изделия, наборы к праздникам и предложения предзаказа. Раздел открывается вместе с ростом витрины.', path: '/promotions' });

/* Акции и спецпредложения — направление развития (ТЗ §9-§10): полезный раздел старой
   витрины. В старой версии показывались 3 акции с конкретными городами, однако механизм
   привязки акции к изделию исполнителя в новой платформе ещё не реализован, поэтому
   раздел открывается честной страницей направления без фиктивных предложений. */
export default function PromotionsPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-graphite">Акции и специальные предложения</h1>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
          <Clock3 className="h-3.5 w-3.5" aria-hidden /> В развитии
        </span>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-graphite-soft">
        Здесь кондитеры и мастерские будут размещать свои специальные предложения: скидки на готовые
        изделия, праздничные наборы, выгодные условия предзаказа. Раздел откроется, как только
        исполнители платформы начнут публиковать акции в своих витринах — все предложения будут
        проходить модерацию и привязываться к реальным изделиям и услугам.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 grid-cols-1">
        <div className="card p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><BadgePercent className="h-5 w-5 text-berry" aria-hidden /> Что появится в разделе</p>
          <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
            <li>• Скидки кондитеров на готовые изделия каталога</li>
            <li>• Праздничные наборы и комбинированные предложения</li>
            <li>• Условия предзаказа к датам с высоким спросом</li>
          </ul>
          <p className="mt-3 text-xs text-graphite-soft">
            Каждая акция будет явно указывать, к какому изделию или услуге она относится и на каких
            условиях действует.
          </p>
        </div>
        <div className="card p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><Megaphone className="h-5 w-5 text-berry" aria-hidden /> Кондитерам и мастерским</p>
          <p className="mt-3 text-sm leading-relaxed text-graphite-soft">
            Публикация акций появится в кабинете исполнителя вместе с управлением витриной. Если вы
            хотите участвовать в запуске раздела и предложить свои условия — напишите в поддержку:
            мы свяжемся и подключим вас в числе первых.
          </p>
          <Link href="/support" className="link-action mt-3 inline-block">Написать в поддержку →</Link>
        </div>
      </div>

      <div className="mt-6 rounded-2xl bg-powder-soft p-5">
        <p className="flex items-center gap-2 font-semibold text-graphite"><Sparkles className="h-5 w-5 text-berry" aria-hidden /> Что доступно уже сейчас</p>
        <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
          Выгодные условия можно согласовать напрямую: опишите задачу в панели желания — кондитеры
          предложат варианты с ценой и сроком, а готовые изделия с честными ценами уже ждут в каталоге.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <Link href="/wish" className="link-action">Описать желание →</Link>
          <Link href="/catalog" className="link-action">Открыть каталог →</Link>
        </div>
      </div>
    </div>
  );
}

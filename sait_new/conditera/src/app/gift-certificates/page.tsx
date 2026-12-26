import Link from 'next/link';
import { Clock3, Gift, ShieldCheck } from 'lucide-react';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Подарочные сертификаты', description: 'Подарочные сертификаты Conditera на сладкие изделия и услуги кондитеров. Механика покупки и применения готовится — сейчас сертификаты не продаются и не принимаются к оплате.', path: '/gift-certificates' });

/* Подарочные сертификаты — направление развития (ТЗ §9-§10, §6.4). В старой версии был
   лендинг с кнопкой «Купить сертификат», но реального механизма покупки и погашения за
   кнопкой не было. Новый проект не продаёт сертификаты, пока не готов механизм: номиналов,
   срока действия и условий применения не обещаем (ТЗ §6.4: не выдавать неработающий
   механизм за действующий продукт). */
export default function GiftCertificatesPage() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold text-graphite">Подарочные сертификаты</h1>
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
          <Clock3 className="h-3.5 w-3.5" aria-hidden /> В развитии
        </span>
      </div>
      <p className="mt-3 max-w-3xl text-sm leading-relaxed text-graphite-soft">
        Подарочный сертификат Conditera — способ подарить не конкретное изделие, а выбор: получатель
        сам опишет своё желание или выберет изделие у любого кондитера платформы. Механика покупки,
        номиналы и срок действия сейчас готовятся — мы откроем продажи, только когда сертификаты
        будут работать от покупки до применения без оговорок.
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 grid-cols-1">
        <div className="card p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><Gift className="h-5 w-5 text-berry" aria-hidden /> Как планирует работать</p>
          <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
            <li>• Сертификат привязывается к балансу получателя на платформе</li>
            <li>• Номиналы и срок действия будут опубликованы до начала продаж</li>
            <li>• Применение — при заказе изделий и услуг кондитеров платформы</li>
          </ul>
        </div>
        <div className="card p-5">
          <p className="flex items-center gap-2 font-semibold text-graphite"><ShieldCheck className="h-5 w-5 text-berry" aria-hidden /> Честное обещание</p>
          <p className="mt-3 text-sm leading-relaxed text-graphite-soft">
            Сейчас сертификаты не продаются и не принимаются к оплате: мы не размещаем кнопки
            покупки, за которыми нет реального механизма. Условия появятся на этой странице
            одновременно с запуском.
          </p>
        </div>
      </div>

      <div className="mt-6 rounded-2xl bg-powder-soft p-5">
        <p className="font-semibold text-graphite">Подарок, который работает уже сегодня</p>
        <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
          Опишите в панели желания, кому и по какому поводу подарок, — кондитеры предложат варианты
          с ценой и сроком. А готовые изделия с понятными ценами уже есть в каталоге.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <Link href="/wish" className="link-action">Описать подарок →</Link>
          <Link href="/catalog" className="link-action">Выбрать изделие →</Link>
        </div>
      </div>
    </div>
  );
}

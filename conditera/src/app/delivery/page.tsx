import { buildSeoMetadata } from '@/lib/seo';
export const metadata = buildSeoMetadata({ title: 'Доставка', description: 'Передача заказа на Conditera: сроки изготовления у каждого предложения, самовывоз у кондитера или доставка — условия фиксируются с исполнителем до оплаты.', path: '/delivery' });

// Информация о доставке — соответствует реализованной модели заказов (самовывоз/курьер/пункт выдачи)
export default function DeliveryPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="font-display text-3xl font-semibold text-graphite">Доставка</h1>
      <div className="mt-6 space-y-4 text-graphite-soft">
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Самовывоз</h2>
          <p className="mt-1 text-sm">Бесплатно. Адрес и время согласуются с кондитером в карточке заказа. Подтверждение передачи фиксируется в статусе заказа.</p>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Курьерская доставка</h2>
          <p className="mt-1 text-sm">Стоимость и условия доставки кондитер указывает при согласовании заказа — до подтверждения оплаты. Срок выбирается при оформлении.</p>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Пункты выдачи</h2>
          <p className="mt-1 text-sm">Подключение пунктов выдачи партнёров — этап развития B2B-линии; пока доступен самовывоз и курьер.</p>
        </div>
        <p className="text-sm text-warmgray">Изделия с кремом доставляются в термопакетах по правилам хранения (от +2 до +6 °C) — см. карточку товара.</p>
      </div>
    </div>
  );
}

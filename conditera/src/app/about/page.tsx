import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'О платформе', description: 'Как устроена Conditera: опишите желание своими словами — платформа подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ. Прямые заказы и честные условия.', path: '/about' });

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-3xl font-bold text-graphite">О платформе Conditera</h1>
      <p className="mt-4 text-graphite-700">
        «Уездный кондитер» — многосторонний маркетплейс локального праздничного рынка. Мы соединяем людей, которые заказывают праздник,
        с теми, кто его создаёт: домашними и профессиональными кондитерами, студиями, поставщиками, курьерами и исполнителями услуг.
      </p>

      <section id="payments" className="mt-8">
        <h2 className="text-xl font-semibold text-graphite">Оплата и защита покупателя</h2>
        <p className="mt-3 text-graphite-700">
          Первая платёжная модель — <strong>прямой расчёт покупателя с кондитером</strong> (СБП, карта, наличные). Conditera не удерживает
          деньги: покупатель переводит средства напрямую исполнителю по согласованным реквизитам, заявляет о переводе в кабинете,
          а кондитер после фактической проверки поступления отдельно подтверждает получение. Только после подтверждения заказ переходит
          к производству.
        </p>
        <p className="mt-3 text-graphite-700">
          Нажатие «Я оплатил» создаёт только заявление о переводе — не факт оплаты. Если кондитер не подтверждает поступление,
          заказ не идёт в производство и можно открыть спор с доказательствами. Изменение согласованной цены или состава после
          подтверждения — только через повторное согласие сторон.
        </p>
      </section>

      <section id="suppliers" className="mt-8">
        <h2 className="text-xl font-semibold text-graphite">Поставщикам и производителям</h2>
        <p className="mt-3 text-graphite-700">
          Каталог ингредиентов, инвентаря, декора и упаковки, бренд-страницы и оптовые условия развиваются по этапам B2B-линии
          полного ТЗ. Рекламные размещения всегда маркируются и не подменяют органический рейтинг.
        </p>
      </section>

      <section id="partners" className="mt-8">
        <h2 className="text-xl font-semibold text-graphite">Партнёрам лояльности</h2>
        <p className="mt-3 text-graphite-700">
          Баллы начисляются за регистрацию и оплаченные заказы, списываются у партнёров по согласованному API с идемпотентными
          транзакциями. Начисления за фиктивные аккаунты и отменённые заказы не проводятся.
        </p>
      </section>

      <section id="contact" className="mt-8">
        <h2 className="text-xl font-semibold text-graphite">Контакты</h2>
        <p className="mt-3 text-graphite-700">
          Чат поддержки — раздел «Поддержка», ежедневно 9:00–21:00. AI-помощник отвечает круглосуточно и передаёт сложные случаи человеку.
        </p>
        <Link href="/support" className="mt-4 inline-block rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep">
          Написать в поддержку
        </Link>
      </section>
    </div>
  );
}

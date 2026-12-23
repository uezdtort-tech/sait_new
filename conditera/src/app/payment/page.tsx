import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';

export const metadata = buildSeoMetadata({ title: 'Оплата', description: 'Расчёты на Conditera: прямой расчёт с кондитером после подтверждения выполнения заказа — платформа не удерживает средства и не принимает предоплату.', path: '/payment' });

// Информация об оплате — первая платёжная модель: прямой расчёт покупатель↔кондитер
export default function PaymentPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="font-display text-3xl font-semibold text-graphite">Оплата</h1>
      <div className="mt-6 space-y-4 text-graphite-soft">
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Прямой расчёт с кондитером</h2>
          <p className="mt-1 text-sm">
            Кондитера не удерживает деньги покупателя: вы переводите средства напрямую исполнителю — по СБП, на карту или наличными при получении.
            Согласованные реквизиты видны в карточке заказа.
          </p>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Как подтверждается оплата</h2>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-sm">
            <li>Кондитер принимает заказ — появляются реквизиты для прямого перевода.</li>
            <li>Вы переводите деньги и нажимаете «Я оплатил», приложив комментарий (банк, время, сумма).</li>
            <li>Кондитер проверяет фактическое поступление и отдельно подтверждает его.</li>
            <li>Только после подтверждения заказ переходит к производству.</li>
          </ol>
        </div>
        <div className="card p-5">
          <h2 className="font-semibold text-graphite">Защита покупателя</h2>
          <p className="mt-1 text-sm">
            «Я оплатил» — заявление, а не факт оплаты. Если кондитер не подтверждает поступление, заказ не идёт в производство,
            а вы можете открыть спор с доказательствами. Бонусные баллы начисляются после подтверждения оплаты.
          </p>
        </div>
        <p className="text-sm text-warmgray">
          YooKassa и эскроу — будущие опциональные адаптеры, сейчас выключены. Подробнее: <Link href="/about#payments" className="link-action">О платформе</Link>.
        </p>
      </div>
    </div>
  );
}

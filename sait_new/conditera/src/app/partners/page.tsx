import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { Boxes, Building2, MapPin, Truck, Gift, ClipboardList, RefreshCcw, Send, CheckCircle2, Clock3 } from 'lucide-react';

export const metadata = buildSeoMetadata({ title: 'Партнёрам и бизнесу', description: 'Conditera для бизнеса: сладкие столы и корпоративные подарки от кондитеров платформы, партнёрская программа для организаций.', path: '/partners' });

// Направления экосистемы: доступное сегодня и в развитии — честные статусы (ТЗ §3.11, §9).
// Каждый блок заканчивается понятным действием, ни одна секция не притворяется работающей.
export default function PartnersPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <section className="overflow-hidden rounded-3xl bg-powder-soft">
        <div className="p-6 sm:p-10">
          <h1 className="font-display text-3xl font-semibold text-graphite sm:text-4xl">Партнёрам и бизнесу</h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-graphite-soft sm:text-base">
            Conditera развивается как экосистема: кондитеры и мастерские — уже сегодня, а рядом с ними
            поставщики, площадки, доставка и корпоративные заказы. На этой странице — честное состояние
            каждого направления и способы сотрудничества. Работающие направления помечены зелёным,
            развивающиеся — янтарным.
          </p>
        </div>
      </section>

      {/* Доступно сегодня */}
      <section className="mt-8" aria-labelledby="now-title">
        <h2 id="now-title" className="flex items-center gap-2 font-display text-2xl font-semibold text-graphite">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" aria-hidden /> Доступно сегодня
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 grid-cols-1">
          <div className="card p-5">
            <p className="flex items-center gap-2 font-semibold text-graphite"><Truck className="h-5 w-5 text-berry" aria-hidden /> Услуги кондитеров и доставки</p>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
              Мастер-классы, выездной кондитер, сладкие столы и доставка уже работают как услуги:
              покупатель отправляет заявку, исполнитель отвечает предложением, цена и срок согласуются до оплаты.
            </p>
            <Link href="/catalog?type=service" className="link-action mt-3 inline-block">Смотреть услуги →</Link>
          </div>
          <div className="card p-5">
            <p className="flex items-center gap-2 font-semibold text-graphite"><ClipboardList className="h-5 w-5 text-berry" aria-hidden /> Индивидуальные и групповые заявки</p>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
              Праздник на 30 гостей или нестандартный проект — опишите задачу в панели желания или
              конструкторе: кондитеры платформы предложат варианты с ценой и сроком.
            </p>
            <Link href="/wish" className="link-action mt-3 inline-block">Описать задачу →</Link>
          </div>
        </div>
      </section>

      {/* В развитии */}
      <section className="mt-10" aria-labelledby="next-title">
        <h2 id="next-title" className="flex items-center gap-2 font-display text-2xl font-semibold text-graphite">
          <Clock3 className="h-5 w-5 text-amber-600" aria-hidden /> В развитии
        </h2>
        <p className="mt-1 text-sm text-graphite-soft">
          Направления проектируются; если вы представляете одну из этих областей — мы будем рады обсудить пилотное сотрудничество.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 grid-cols-1">
          {[
            { id: 'suppliers', icon: Boxes, title: 'Поставщики ингредиентов и декора', text: 'B2B-витрины сырья, упаковки, декора и оборудования для мастерских: каталог с оптовыми условиями и повторными заказами.', anchor: 'suppliers' },
            { id: 'corporate', icon: Building2, title: 'Корпоративные заказы', text: 'Регулярные поставки десертов в офисы и крупные мероприятия: тарифы, документы, централизованная оплата — отдельного контура ещё нет.', anchor: 'corporate' },
            { id: 'venues', icon: MapPin, title: 'Площадки для праздников', text: 'Залы, лофты и детские студии рядом с десертом: бронирование площадки и торта в одном запросе.', anchor: 'venues' },
            { id: 'couriers', icon: RefreshCcw, title: 'Курьерская и логистическая сеть', text: 'Сегодня доставка согласуется с кондитером напрямую. Сеть проверенных курьеров с термоконтейнерами — в проектировании.', anchor: 'couriers' },
            { id: 'certificates', icon: Gift, title: 'Подарочные сертификаты', text: 'Электронные сертификаты разных номиналов к любой карточке платформы — появится вместе с платёжным контуром.', anchor: 'certificates', href: '/gift-certificates' },
            { id: 'telegram', icon: Send, title: 'Telegram-канал и бот', text: 'Уведомления о статусах заказов и напоминания о праздниках в мессенджере — в разработке.', anchor: 'telegram' },
          ].map((d) => {
            const Icon = d.icon;
            return (
              <div key={d.id} id={d.anchor} className="card scroll-mt-24 p-5">
                <p className="flex items-center gap-2 font-semibold text-graphite-soft"><Icon className="h-5 w-5 text-warmgray" aria-hidden /> {d.title}</p>
                <p className="mt-2 text-sm leading-relaxed text-graphite-soft">{d.text}</p>
                <span className="mt-3 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">В развитии</span>
                {'href' in d && d.href && (
                  <Link href={d.href} className="link-action ml-3 inline-block text-xs">Подробнее →</Link>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Как связаться */}
      <section className="mt-10 rounded-3xl border border-line bg-card p-6 sm:p-8" aria-labelledby="contact-title">
        <h2 id="contact-title" className="font-display text-xl font-semibold text-graphite">Обсудить сотрудничество</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-graphite-soft">
          Расскажите о себе и направлении — команда платформы обсудит условия пилота. Мы не публикуем
          фиктивные «успешные кейсы» и не обещаем гарантированный поток заказов: сначала посмотрим на
          реальные возможности и потребности обеих сторон.
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Link href="/support" className="btn-primary inline-flex px-6">Написать в поддержку</Link>
          <Link href="/about" className="inline-flex items-center rounded-xl border border-berry px-5 py-2.5 font-medium text-berry-deep hover:bg-berry-tint">О платформе</Link>
        </div>
      </section>
    </div>
  );
}

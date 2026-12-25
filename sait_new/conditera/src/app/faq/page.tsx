import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { ChevronRight, Search } from 'lucide-react';

export const metadata = buildSeoMetadata({ title: 'FAQ — частые вопросы', description: 'Частые вопросы о Conditera: как описать желание и заказать торт, как выбрать кондитера, как проходит согласование цены, оплата и решение споров.', path: '/faq' });

// FAQ по реальным процессам платформы: только подтверждённые механизмы (прямой расчёт,
// подтверждение оплаты кондитером, модерация карточек и отзывов, бонусы, конструктор).
// Внутренние статусы системы в пользовательских ответах не упоминаются.
const FAQ_GROUPS: { group: string; items: { q: string; a: React.ReactNode }[] }[] = [
  {
    group: 'Заказ и оплата',
    items: [
      {
        q: 'Как заказать торт или услугу?',
        a: <>Опишите желание на <Link href="/wish" className="text-berry hover:underline">панели желания</Link> — система сама подберёт готовые изделия, услуги кондитеров или организует индивидуальный заказ. Можно выбрать изделие прямо в <Link href="/catalog" className="text-berry hover:underline">каталоге</Link> или собрать торт в <Link href="/constructor" className="text-berry hover:underline">конструкторе</Link>.</>,
      },
      {
        q: 'Как проходит оплата?',
        a: <>Оплата — напрямую кондитеру: СБП, карта или наличные. После перевода вы сообщаете об оплате, кондитер проверяет поступление и подтверждает. Заявление о переводе — не факт оплаты: заказ считается оплаченным только после подтверждения кондитером (см. <Link href="/terms" className="text-berry hover:underline">правила платформы</Link>).</>,
      },
      {
        q: 'Может ли цена измениться после заказа?',
        a: <>Согласованная цена неизменна в пределах принятого предложения. Если вы просите дополнения после согласования — кондитер отправит обновлённое предложение, и вы решаете, принимать ли его.</>,
      },
      {
        q: 'Что делать, если что-то пошло не так?',
        a: <>Откройте спор по конкретному заказу в кабинете с доказательствами (фото, переписка). Сначала обсудите решение с кондитером — большинство вопросов решается диалогом; при необходимости подключается поддержка.</>,
      },
    ],
  },
  {
    group: 'Доставка и сроки',
    items: [
      {
        q: 'Как получить заказ?',
        a: <>Способ получения согласуется в заказе: самовывоз от кондитера или доставка (условия и стоимость указаны в карточке исполнителя и в заявке). Для услуг — в согласованное время.</>,
      },
      {
        q: 'Сколько времени нужно на изготовление?',
        a: <>В карточке каждого изделия указан минимальный срок изготовления. Индивидуальные торты обычно требуют 2–5 дней, точный срок фиксируется в предложении кондитера до подтверждения заказа.</>,
      },
    ],
  },
  {
    group: 'Профессионалам',
    items: [
      {
        q: 'Как стать кондитером на платформе?',
        a: <>Зарегистрируйтесь, затем начните работу в мастерской: заполните профиль мастерской, разместите изделия и услуги — карточки проходят модерацию на честность условий. Подробности на <Link href="/for-confectioners" className="text-berry hover:underline">странице для профессионалов</Link>.</>,
      },
      {
        q: 'Как платформа участвует в расчётах?',
        a: <>Платформа не удерживает деньги покупателя: расчёты идут напрямую между покупателем и исполнителем, заработок учитывается в кабинете кондитера по завершённым заказам.</>,
      },
      {
        q: 'Кто отвечает за состав и аллергены?',
        a: <>Исполнитель указывает состав, аллергены и условия хранения в карточке и диалоге с покупателем. Покупателю стоит сообщить об ограничениях заранее — в описании желания или в переписке.</>,
      },
    ],
  },
  {
    group: 'Бонусы и отзывы',
    items: [
      {
        q: 'Как работают бонусы?',
        a: <>За регистрацию начисляются приветственные баллы, за оплаченные заказы — бонусные начисления. Баллы и их история видны в <Link href="/loyalty" className="text-berry hover:underline">разделе бонусов</Link>.</>,
      },
      {
        q: 'Кто может оставить отзыв?',
        a: <>Отзывы о заказах оставляют покупатели; каждый отзыв проходит модерацию, фейковые отзывы и накрутка рейтинга запрещены правилами. Смотреть <Link href="/reviews" className="text-berry hover:underline">отзывы платформы</Link>.</>,
      },
    ],
  },
  {
    group: 'AI-помощник',
    items: [
      {
        q: 'Что умеет AI-ассистент?',
        a: <>Ассистент помогает подобрать изделие, отвечает по правилам платформы и статусу ваших заказов, готовит проекты обращений. Критические решения (создание заказа, подтверждение оплаты) всегда остаются за участниками. Открыть <Link href="/assistant" className="text-berry hover:underline">ассистента</Link>.</>,
      },
    ],
  },
];

export default function FaqPage() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="font-display text-3xl font-semibold text-graphite">Помощь и FAQ</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-graphite-soft">
        Короткие ответы на частые вопросы о реальных процессах платформы. Не нашли свой вопрос —
        <Link href="/support" className="text-berry hover:underline"> чат поддержки</Link> или
        <Link href="/assistant" className="text-berry hover:underline"> AI-ассистент</Link>.
      </p>

      <nav className="mt-6 flex flex-wrap gap-2" aria-label="Разделы FAQ">
        {FAQ_GROUPS.map((g) => (
          <a key={g.group} href={`#${encodeURIComponent(g.group)}`} className="inline-flex items-center gap-1 rounded-full border border-line bg-card px-3 py-1.5 text-xs text-graphite-soft hover:border-berry/40 hover:text-berry">
            {g.group} <ChevronRight className="h-3 w-3" aria-hidden />
          </a>
        ))}
      </nav>

      <div className="mt-8 space-y-10">
        {FAQ_GROUPS.map((g) => (
          <section key={g.group} id={g.group} className="scroll-mt-24" aria-labelledby={`faq-${g.group}`}>
            <h2 id={`faq-${g.group}`} className="flex items-center gap-2 font-display text-xl font-semibold text-graphite">
              <Search className="h-4 w-4 text-berry" aria-hidden /> {g.group}
            </h2>
            <div className="mt-4 space-y-3">
              {g.items.map((it) => (
                <details key={it.q} className="group card p-4 open:border-berry/40">
                  <summary className="cursor-pointer list-none text-sm font-semibold text-graphite marker:hidden">
                    {it.q}
                  </summary>
                  <div className="mt-2 text-sm leading-relaxed text-graphite-soft">{it.a}</div>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>

      <p className="mt-10 rounded-2xl bg-powder-soft p-4 text-sm text-graphite-soft">
        Этот FAQ описывает текущие процессы платформы. Правовая сторона отношений — в{' '}
        <Link href="/terms" className="text-berry hover:underline">пользовательском соглашении</Link> и{' '}
        <Link href="/privacy" className="text-berry hover:underline">политике конфиденциальности</Link>.
      </p>
    </div>
  );
}

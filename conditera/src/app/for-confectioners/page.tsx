import Link from 'next/link';
import { buildSeoMetadata } from '@/lib/seo';
import { queryOne } from '@/lib/db';
import {
  Store, CalendarDays, ClipboardList, Wallet, ArrowRight, BookOpen, Bot, CheckCircle2,
  ShieldCheck, Sparkles, ChefHat, TrendingUp,
} from 'lucide-react';

export const metadata = buildSeoMetadata({ title: 'Профессионалам', description: 'Conditera для кондитеров и мастерских: витрина с каталогом, заявки из панели желания и конструктора, панель производства, прямой расчёт с покупателем.', path: '/for-confectioners' });
export const dynamic = 'force-dynamic';

// Возможности кондитера: только реально работающие функции платформы (ТЗ §8, §12)
const FEATURES = [
  { icon: Store, title: 'Витрина изделий и услуг', text: 'Каталог с фото, составом и ценой; мастер-классы, выездной кондитер, сладкие столы и доставка — карточки услуг с правилами расчёта' },
  { icon: CalendarDays, title: 'Заявки из конструктора и панели желания', text: 'Покупатели описывают задачу своими словами — вы видите подходящие заявки и отправляете предложения с ценой и сроком' },
  { icon: ClipboardList, title: 'Управление заказами', text: 'Принятие и отклонение, производственные стадии, отметка готовности и передачи заказа' },
  { icon: Wallet, title: 'Прямые расчёты и учёт заработка', text: 'Покупатель платит напрямую (СБП, карта, наличные), вы подтверждаете оплату; сумма завершённых заказов отражается в кабинете' },
  { icon: BookOpen, title: 'Рецепты и производственные шаблоны', text: 'Личные рецепты и заготовки — база для быстрого расчёта новых заказов' },
  { icon: Bot, title: 'AI-ассистент', text: 'Подготовка ответов покупателям и навигация по процессам платформы; решения остаются за вами' },
];

const STEPS = [
  { n: '01', title: 'Зарегистрируйтесь', text: 'Обычная регистрация покупателя — затем роль кондитера или мастерской' },
  { n: '02', title: 'Заполните профиль мастерской', text: 'Город, описание, фото — покупатели видят, кто выполняет заказ' },
  { n: '03', title: 'Разместите карточки', text: 'Изделия и услуги проходят модерацию: проверяем содержание и честные условия' },
  { n: '04', title: 'Получайте заказы', text: 'Корзина, заявки на услуги, конструктор и панель желания — предложения отправляете вы' },
];

export default async function ForConfectionersPage() {
  // Реальный масштаб платформы, без вымышленных цифр
  const stats = await queryOne<{ conditers: string; goods: string; services: string; cities: string }>(
    `select (select count(distinct p.conditer_id) from public.products p where p.is_active = true and p.moderation_state = 'approved')::text as conditers,
            (select count(*) from public.products p where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'good')::text as goods,
            (select count(*) from public.products p where p.is_active = true and p.moderation_state = 'approved' and p.kind = 'service')::text as services,
            (select count(distinct pr.city) from public.profiles pr where pr.account_state = 'active' and pr.city is not null)::text as cities`
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      {/* Hero */}
      <section className="overflow-hidden rounded-3xl bg-berry-tint">
        <div className="grid gap-6 p-6 sm:p-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-center grid-cols-1">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-card px-3 py-1 text-xs font-semibold text-berry-deep">
              <ChefHat className="h-3.5 w-3.5" aria-hidden /> Пространство профессионалов
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold text-graphite sm:text-4xl">
              Продавайте изделия и услуги, не становясь оператором платформы
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-graphite-soft sm:text-base">
              Conditera берёт на себя координацию: покупатель описывает потребность, система сопоставляет её
              с вашими возможностями и приводит к вам. Вы управляете производством, ценой и сроком,
              а расчёты идут напрямую с покупателем.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/register" className="btn-primary inline-flex items-center gap-2 px-6">Стать кондитером <ArrowRight className="h-4 w-4" aria-hidden /></Link>
              <Link href="/workshop" className="inline-flex items-center gap-2 rounded-xl border border-berry px-5 py-2.5 font-medium text-berry-deep hover:bg-card">У меня уже есть аккаунт</Link>
            </div>
            <p className="mt-4 text-xs text-warmgray">
              Сейчас на платформе: {stats?.conditers ?? 0} кондитеров и мастерских, {stats?.goods ?? 0} изделий, {stats?.services ?? 0} услуг, {stats?.cities ?? 0} город(а) присутствия.
            </p>
          </div>
          <div className="rounded-2xl bg-card p-5 shadow-sm">
            <p className="flex items-center gap-2 text-sm font-bold text-graphite"><ShieldCheck className="h-4 w-4 text-berry" aria-hidden /> Принципы участия</p>
            <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
              <li>• Карточки проходят модерацию — в витрине только честные условия</li>
              <li>• Платформа не удерживает деньги покупателя: расчёты прямые</li>
              <li>• Вы подтверждаете оплату после проверки поступления</li>
              <li>• Спорные ситуации разбираются по правилам платформы при поддержке</li>
            </ul>
          </div>
        </div>
      </section>

      {/* Возможности */}
      <section className="mt-10" aria-labelledby="feat-title">
        <h2 id="feat-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Что вы получаете</h2>
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 grid-cols-1">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div key={f.title} className="card flex flex-col gap-2 p-5">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-berry-tint">
                  <Icon className="h-5 w-5 text-berry" aria-hidden />
                </span>
                <p className="font-semibold text-graphite">{f.title}</p>
                <p className="text-sm leading-relaxed text-graphite-soft">{f.text}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Как начать */}
      <section className="mt-10" aria-labelledby="start-title">
        <h2 id="start-title" className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Как начать</h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4 grid-cols-1">
          {STEPS.map((s) => (
            <li key={s.n} className="card flex flex-col gap-2 p-5">
              <span className="font-mono text-xs font-semibold text-warmgray">{s.n}</span>
              <span className="text-sm font-semibold text-graphite">{s.title}</span>
              <span className="text-xs leading-relaxed text-graphite-soft">{s.text}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm text-graphite-soft">
          Текущие правила участия и разбор спорных ситуаций — в <Link href="/terms" className="text-berry hover:underline">правилах платформы</Link>.
        </p>
      </section>

      {/* Растём вместе: развитие мастерской без обещаний дохода */}
      <section id="grow" className="mt-10 scroll-mt-24 overflow-hidden rounded-3xl bg-powder-soft">
        <div className="grid gap-6 p-6 sm:p-10 lg:grid-cols-[1fr_0.8fr] lg:items-center grid-cols-1">
          <div>
            <h2 className="font-display text-2xl font-semibold text-graphite sm:text-3xl">Растём вместе</h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-graphite-soft sm:text-base">
              Начните с витрины изделий и расширяйтесь, когда будете готовы: услуги, заявки из панели
              желания, заказы из конструктора. Инструменты мастерской растут вместе с вашим бизнесом —
              без обязательных подписок и скрытых условий.
            </p>
            <ul className="mt-4 space-y-2 text-sm text-graphite-soft">
              {[
                'Добавляйте услуги — они появляются в подборках и панели желания',
                'Откликайтесь на индивидуальные заявки покупателей',
                'Отслеживайте завершённые заказы и заработок в кабинете',
                'Получайте обратную связь через подтверждённые отзывы',
              ].map((t) => (
                <li key={t} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden /> {t}
                </li>
              ))}
            </ul>
            <Link href="/register" className="btn-primary mt-5 inline-flex items-center gap-2 px-6">
              <Sparkles className="h-4 w-4" aria-hidden /> Начать бесплатно
            </Link>
          </div>
          <div className="rounded-2xl bg-card p-5 shadow-sm">
            <p className="flex items-center gap-2 text-sm font-bold text-graphite"><TrendingUp className="h-4 w-4 text-berry" aria-hidden /> Честно о результатах</p>
            <p className="mt-2 text-sm leading-relaxed text-graphite-soft">
              Платформа не обещает гарантированный поток заказов или доход — это зависит от региона,
              ассортимента и рейтинга. Мы обещаем другое: понятные процессы, прямые расчёты и рабочие
              инструменты мастерской, которые уже используются на платформе.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

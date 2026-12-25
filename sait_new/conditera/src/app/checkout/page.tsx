'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';
import { toast } from 'sonner';

// Корзина/оформление по референсу: позиции со степперами, сводка «Товары / Доставка / Всего», ягодная CTA
export default function CheckoutPage() {
  const router = useRouter();
  const items = useCartStore((s) => s.items);
  const setQty = useCartStore((s) => s.setQty);
  const remove = useCartStore((s) => s.remove);
  const clear = useCartStore((s) => s.clear);
  const [busy, setBusy] = useState(false);
  const [deliveryMethod, setDeliveryMethod] = useState<'pickup' | 'courier' | 'pickup_point'>('pickup');
  const [city, setCity] = useState('');
  const [street, setStreet] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [comment, setComment] = useState('');
  const [paymentHint, setPaymentHint] = useState<'sbp' | 'card' | 'cash' | 'other'>('sbp');

  const totalMinor = items.reduce((a, i) => a + i.priceMinor * i.qty, 0);
  const conditers = new Set(items.map((i) => i.conditerId));
  const canCheckout = items.length > 0 && conditers.size === 1 && name.trim() && phone.trim();
  const fmt = (m: number) => `${new Intl.NumberFormat('ru-RU').format(Math.round(m / 100))} ₽`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ order_id: string; total_minor: number; message: string }>('/api/orders', {
      items: items.map((i) => ({ productId: i.productId, qty: i.qty })),
      idempotency_key: (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`),
      delivery_method: deliveryMethod,
      delivery_address: deliveryMethod === 'pickup' ? null : { city, street },
      delivery_at: deliveryDate ? new Date(deliveryDate).toISOString() : null,
      contact_name: name,
      contact_phone: phone,
      comment,
      payment_method_hint: paymentHint,
    });
    setBusy(false);
    if (res.ok) {
      clear();
      toast.success(res.data.message);
      router.push('/cabinet');
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  if (items.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <h1 className="font-display text-3xl font-semibold text-graphite">Корзина пуста</h1>
        <p className="mt-2 text-graphite-soft">Выберите изделие в каталоге — или создайте индивидуальный проект.</p>
        <Link href="/catalog" className="btn-primary mt-6">В каталог</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="font-display text-3xl font-semibold text-graphite">Корзина</h1>
      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px] grid-cols-1">
        <form onSubmit={submit} className="space-y-6">
          {/* Позиции со степперами */}
          <section className="card divide-y divide-line" aria-label="Товары в корзине">
            {items.map((i) => (
              <div key={i.productId} className="flex flex-wrap items-center gap-4 p-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/images/p-${slugOf(i.slug)}.jpg`} alt="" className="h-16 w-16 rounded-xl object-cover" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                <div className="min-w-40 flex-1">
                  <Link href={`/product/${i.slug}`} className="text-sm font-semibold text-graphite hover:text-berry">{i.title}</Link>
                  <p className="text-xs text-warmgray">{i.conditerName}</p>
                  <p className="mt-1 text-sm font-bold text-graphite">{fmt(i.priceMinor)}</p>
                </div>
                <div className="flex items-center gap-2" aria-label={`Количество ${i.title}`}>
                  <button type="button" onClick={() => setQty(i.productId, i.qty - 1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-graphite-soft hover:bg-milk-deep touch-target" aria-label="Уменьшить">
                    <Minus className="h-4 w-4" />
                  </button>
                  <span className="w-8 text-center text-sm font-semibold">{i.qty}</span>
                  <button type="button" onClick={() => setQty(i.productId, i.qty + 1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-graphite-soft hover:bg-milk-deep touch-target" aria-label="Увеличить">
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
                <button type="button" onClick={() => remove(i.productId)} className="rounded-full p-2 text-warmgray hover:text-berry touch-target" aria-label={`Убрать ${i.title}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            {conditers.size > 1 && (
              <p className="bg-berry-tint p-4 text-sm text-berry">В корзине изделия разных кондитеров — прямой расчёт идёт с одним исполнителем за заказ. Оставьте позиции одного.</p>
            )}
          </section>

          {/* Получение */}
          <section className="card p-5" aria-label="Получение">
            <p className="text-sm font-bold text-graphite">Получение</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
              <label className="chip cursor-pointer">
                <input type="radio" name="dm" checked={deliveryMethod === 'pickup'} onChange={() => setDeliveryMethod('pickup')} className="accent-berry" /> Самовывоз (бесплатно)
              </label>
              <label className="chip cursor-pointer">
                <input type="radio" name="dm" checked={deliveryMethod === 'courier'} onChange={() => setDeliveryMethod('courier')} className="accent-berry" /> Курьер
              </label>
              <label className="chip cursor-pointer">
                <input type="radio" name="dm" checked={deliveryMethod === 'pickup_point'} onChange={() => setDeliveryMethod('pickup_point')} className="accent-berry" /> Пункт выдачи
              </label>
              <div>
                <label className="text-xs text-warmgray" htmlFor="dd">Дата события</label>
                <input id="dd" type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="input-base mt-1 text-sm" />
              </div>
              {deliveryMethod !== 'pickup' && (
                <>
                  <div>
                    <label className="text-xs text-warmgray" htmlFor="city">Город</label>
                    <input id="city" value={city} onChange={(e) => setCity(e.target.value)} className="input-base mt-1 text-sm" />
                  </div>
                  <div>
                    <label className="text-xs text-warmgray" htmlFor="street">Адрес</label>
                    <input id="street" value={street} onChange={(e) => setStreet(e.target.value)} className="input-base mt-1 text-sm" />
                  </div>
                </>
              )}
            </div>
          </section>

          {/* Контакты и способ расчёта */}
          <section className="card p-5" aria-label="Контакты">
            <p className="text-sm font-bold text-graphite">Контактные данные</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 grid-cols-1">
              <div>
                <label className="text-xs text-warmgray" htmlFor="cn">Имя и фамилия</label>
                <input id="cn" required value={name} onChange={(e) => setName(e.target.value)} className="input-base mt-1 text-sm" />
              </div>
              <div>
                <label className="text-xs text-warmgray" htmlFor="cp">Телефон</label>
                <input id="cp" required value={phone} onChange={(e) => setPhone(e.target.value)} className="input-base mt-1 text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="text-xs text-warmgray" htmlFor="cc">Комментарий к заказу</label>
                <textarea id="cc" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} className="input-base mt-1 text-sm" />
              </div>
            </div>
            <p className="mt-4 text-sm font-bold text-graphite">Способ прямого расчёта</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {([['sbp', 'СБП'], ['card', 'Карта'], ['cash', 'Наличные'], ['other', 'Другое']] as const).map(([v, l]) => (
                <label key={v} className={`chip cursor-pointer ${paymentHint === v ? 'chip-active' : ''}`}>
                  <input type="radio" name="pm" checked={paymentHint === v} onChange={() => setPaymentHint(v)} className="sr-only" />
                  {l}
                </label>
              ))}
            </div>
          </section>

          <button type="submit" disabled={busy || !canCheckout} className="btn-primary w-full py-4 text-base">
            {busy ? 'Создаём заказ…' : 'Оформить заказ'}
          </button>
        </form>

        {/* Сводка референса */}
        <aside className="card h-fit p-5 lg:sticky lg:top-24" aria-label="Итог расчёта">
          <p className="text-sm font-bold text-graphite">Итого</p>
          <ul className="mt-3 space-y-2 text-sm text-graphite-soft">
            {items.map((i) => (
              <li key={i.productId} className="flex justify-between">
                <span className="pr-2">{i.title} × {i.qty}</span>
                <span>{fmt(i.priceMinor * i.qty)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-4 space-y-2 border-t border-line pt-4 text-sm">
            <div className="flex justify-between"><dt className="text-graphite-soft">Товары</dt><dd className="font-semibold">{fmt(totalMinor)}</dd></div>
            <div className="flex justify-between"><dt className="text-graphite-soft">Доставка</dt><dd className="text-graphite-soft">{deliveryMethod === 'pickup' ? 'бесплатно' : 'по договорённости с кондитером'}</dd></div>
          </dl>
          <p className="mt-4 flex justify-between border-t border-line pt-4 font-display text-2xl font-bold text-graphite">
            <span>Всего</span>
            <span>{fmt(totalMinor)}</span>
          </p>
          <p className="mt-3 text-xs text-warmgray">
            Оплата — напрямую кондитеру выбранным способом после подтверждения заказа. Бонусные баллы начисляются за оплаченный заказ.
          </p>
        </aside>
      </div>
    </div>
  );
}

function slugOf(slug: string): string {
  // файл фото совпадает с map сидов: slug «makaroni-12» → «p-makaroni.jpg» есть не у всех; скрытие onError обрабатывает отсутствия
  const map: Record<string, string> = {
    'tor-medovik-uezdnyy': 'tor-medovik', 'det-tort-fairytale': 'det-tort', 'svad-dvuh-yarus': 'svad-dvuh-yarus',
    'bento-malenkiy': 'bento', 'makaroni-12': 'makaroni', 'kapkeyki-yagoda-9': 'kapkeyki', 'zeffir-15': 'zeffir',
    'sweet-stol-20': 'sweet-stol', 'pryaniki-10': 'pryaniki', 'konfety-16': 'konfety', 'vyezd-konditer-3h': 'vyezd-konditer', 'mk-kapkeyki': 'mk',
  };
  return map[slug] ?? slug;
}

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useCartStore } from '@/lib/cart-store';
import { apiPost } from '@/lib/api-client';
import { toast } from 'sonner';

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
      <div className="mx-auto max-w-2xl px-4 py-12 text-center">
        <h1 className="text-2xl font-bold text-graphite-800">Корзина пуста</h1>
        <p className="mt-2 text-graphite-600">Выберите изделие в каталоге — или создайте индивидуальный проект.</p>
        <Link href="/catalog" className="mt-4 inline-block rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700">В каталог</Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <h1 className="text-2xl font-bold text-graphite-800">Оформление заказа</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_320px]">
        <form onSubmit={submit} className="space-y-6">
          <section className="rounded-2xl border border-cream-300 bg-cream-100 p-5">
            <h2 className="font-semibold text-graphite-800">Позиции</h2>
            <ul className="mt-3 space-y-3">
              {items.map((i) => (
                <li key={i.productId} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3">
                  <div className="flex-1 min-w-40">
                    <p className="text-sm font-medium text-graphite-800">{i.title}</p>
                    <p className="text-xs text-graphite-400">{i.conditerName}</p>
                  </div>
                  <input
                    type="number" min={1} max={99} value={i.qty}
                    onChange={(e) => setQty(i.productId, Number(e.target.value))}
                    className="w-16 rounded-lg border border-cream-300 p-2 text-sm" aria-label={`Количество ${i.title}`}
                  />
                  <p className="w-24 text-right text-sm font-bold">
                    {new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format((i.priceMinor * i.qty) / 100)}
                  </p>
                  <button type="button" onClick={() => remove(i.productId)} className="text-sm text-red-600 hover:underline">Убрать</button>
                </li>
              ))}
            </ul>
            {conditers.size > 1 && (
              <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">В корзине изделия разных кондитеров — прямой расчёт идёт с одним исполнителем за заказ. Оставьте позиции одного.</p>
            )}
          </section>

          <section className="rounded-2xl border border-cream-300 bg-cream-100 p-5">
            <h2 className="font-semibold text-graphite-800">Получение</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-graphite-700">
                <input type="radio" name="dm" checked={deliveryMethod === 'pickup'} onChange={() => setDeliveryMethod('pickup')} className="mr-2" /> Самовывоз
              </label>
              <label className="text-sm text-graphite-700">
                <input type="radio" name="dm" checked={deliveryMethod === 'courier'} onChange={() => setDeliveryMethod('courier')} className="mr-2" /> Доставка курьером
              </label>
              <label className="text-sm text-graphite-700">
                <input type="radio" name="dm" checked={deliveryMethod === 'pickup_point'} onChange={() => setDeliveryMethod('pickup_point')} className="mr-2" /> Пункт выдачи
              </label>
              <div>
                <label className="text-sm text-graphite-700">Дата события</label>
                <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
              </div>
              {deliveryMethod !== 'pickup' && (
                <>
                  <div>
                    <label className="text-sm text-graphite-700">Город</label>
                    <input value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
                  </div>
                  <div>
                    <label className="text-sm text-graphite-700">Адрес</label>
                    <input value={street} onChange={(e) => setStreet(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
                  </div>
                </>
              )}
            </div>
          </section>

          <section className="rounded-2xl border border-cream-300 bg-cream-100 p-5">
            <h2 className="font-semibold text-graphite-800">Контакты и способ расчёта</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div>
                <label className="text-sm text-graphite-700">Имя</label>
                <input required value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
              </div>
              <div>
                <label className="text-sm text-graphite-700">Телефон</label>
                <input required value={phone} onChange={(e) => setPhone(e.target.value)} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
              </div>
              <div className="sm:col-span-2">
                <label className="text-sm text-graphite-700">Комментарий к заказу</label>
                <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-cream-300 bg-white p-2 text-sm" />
              </div>
              <div className="sm:col-span-2">
                <p className="text-sm font-medium text-graphite-700">Способ прямого расчёта с кондитером</p>
                <div className="mt-1 flex flex-wrap gap-3 text-sm text-graphite-700">
                  {([['sbp', 'СБП'], ['card', 'Карта'], ['cash', 'Наличные'], ['other', 'Другое']] as const).map(([v, l]) => (
                    <label key={v} className="rounded-lg border border-cream-300 bg-white px-3 py-2">
                      <input type="radio" name="pm" checked={paymentHint === v} onChange={() => setPaymentHint(v)} className="mr-2" /> {l}
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </section>
          <button
            type="submit"
            disabled={busy || !canCheckout}
            className="w-full rounded-xl bg-berry-600 px-6 py-4 text-lg font-semibold text-white hover:bg-berry-700 disabled:opacity-50 touch-target"
          >
            {busy ? 'Создаём заказ…' : 'Создать заказ'}
          </button>
        </form>

        <aside className="h-fit rounded-2xl border border-cream-300 bg-cream-100 p-5" aria-label="Итог расчёта">
          <h2 className="font-semibold text-graphite-800">Ваш расчёт</h2>
          <ul className="mt-3 space-y-2 text-sm text-graphite-600">
            {items.map((i) => (
              <li key={i.productId} className="flex justify-between">
                <span className="pr-2">{i.title} × {i.qty}</span>
                <span>{new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format((i.priceMinor * i.qty) / 100)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 flex justify-between border-t border-cream-300 pt-3 text-lg font-bold text-graphite-800">
            <span>Итого</span>
            <span>{new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(totalMinor / 100)}</span>
          </p>
          <p className="mt-3 text-xs text-graphite-400">
            Оплата — напрямую кондитеру выбранным способом. Платформа не удерживает средства; сервисный сбор включён в цену и не меняется после оформления.
          </p>
        </aside>
      </div>
    </div>
  );
}

'use client';

// Заявка на услугу кондитера (§5): параметры, доп. опции, референсы, пожелания,
// дата и способ получения, контакты. Предварительная стоимость показывается
// как ОРИЕНТИР — окончательная цена фиксируется кондитером при согласовании (§6).
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { CheckCircle2, Loader2 } from 'lucide-react';

type ServiceOption = { name: string; price_minor: number; note?: string };

export type ServiceCard = {
  productId: string; slug: string; title: string; baseMinor: number;
  priceNote: string | null; options: ServiceOption[]; serviceTerms: string | null;
  minLeadHours: number; availabilityNote: string | null;
};

export function ServiceRequest({ service, authorized }: { service: ServiceCard; authorized: boolean }) {
  const router = useRouter();
  const [selected, setSelected] = useState<number[]>([]);
  const [form, setForm] = useState({
    event_date: '', participants: '', wish: '',
    ref1: '', ref2: '', ref3: '',
    delivery_method: 'pickup' as 'pickup' | 'courier' | 'pickup_point',
    city: '', address: '', contact_name: '', contact_phone: '',
    payment_method_hint: 'sbp' as 'sbp' | 'card' | 'cash' | 'other',
    comment: '',
  });
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ orderId: string; presum: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Предварительная стоимость: базовая цена + выбранные опции (не окончательная!)
  const presum = useMemo(
    () => service.baseMinor + selected.reduce((s, i) => s + (service.options[i]?.price_minor ?? 0), 0),
    [selected, service]
  );

  const set = (k: keyof typeof form, v: string) => setForm((p) => ({ ...p, [k]: v }));

  function toggleOption(i: number) {
    setSelected((prev) => (prev.includes(i) ? prev.filter((x) => x !== i) : [...prev, i]));
  }

  function validate(): string | null {
    if (form.wish.trim().length < 10) return 'Опишите пожелания — минимум 10 символов';
    if (!form.contact_name.trim() || !form.contact_phone.trim()) return 'Укажите имя и телефон для связи';
    if (form.delivery_method === 'courier' && (!form.city.trim() || !form.address.trim())) return 'Для доставки укажите город и адрес';
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = validate();
    if (v) { setErr(v); toast.error(v); return; }
    setErr(null);
    setBusy(true);
    const refUrls = [form.ref1, form.ref2, form.ref3].map((u) => u.trim()).filter(Boolean);
    const res = await apiPost<{ order_id: string; presum_minor: number; message: string }>('/api/orders/service', {
      product_id: service.productId,
      event_date: form.event_date || null,
      participants: form.participants ? Number(form.participants) : null,
      option_ids: selected,
      wish: form.wish,
      ref_urls: refUrls,
      delivery_method: form.delivery_method,
      delivery_address: form.delivery_method === 'courier' ? { city: form.city, street: form.address } : null,
      contact_name: form.contact_name,
      contact_phone: form.contact_phone,
      payment_method_hint: form.payment_method_hint,
      comment: form.comment || undefined,
      idempotency_key: crypto.randomUUID(),
    });
    setBusy(false);
    if (res.ok) {
      setDone({ orderId: res.data.order_id, presum: res.data.presum_minor ?? presum });
      toast.success('Заявка отправлена кондитеру');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setErr(res.error.message);
      toast.error(res.error.message);
    }
  }

  if (done) {
    return (
      <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-5" role="status">
        <p className="flex items-center gap-2 font-semibold text-emerald-900"><CheckCircle2 className="h-5 w-5" aria-hidden /> Заявка отправлена</p>
        <p className="mt-2 text-sm text-emerald-900">
          Кондитер получил заявку «{service.title}». Предварительная стоимость — <strong>{money(done.presum)}</strong> (не окончательная).
          Он рассмотрит заявку и предложит точную цену, срок и условия — вы подтвердите их в личном кабинете, после чего согласуется оплата напрямую кондитеру.
        </p>
        <div className="mt-3 flex gap-2">
          <Link href="/cabinet" className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep">Перейти в кабинет</Link>
          <button onClick={() => { setDone(null); setSelected([]); }} className="rounded-lg border border-line px-4 py-2 text-sm text-graphite hover:bg-white">Заказать ещё раз</button>
        </div>
      </div>
    );
  }

  if (!authorized) {
    return (
      <div className="rounded-2xl border border-line bg-card p-5">
        <p className="text-sm text-graphite-soft">Чтобы заказать услугу, войдите или зарегистрируйтесь — переписка с кондитером и согласование условий сохранятся в кабинете.</p>
        <Link href={`/login?next=/product/${encodeURIComponent(service.slug)}`} className="btn-primary mt-3 inline-flex items-center justify-center px-4">Войти и заказать услугу</Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="rounded-2xl border border-line bg-card p-5" aria-label="Заявка на услугу">
      <p className="font-semibold text-graphite">Заказать услугу</p>
      <p className="mt-1 text-xs text-warmgray">
        Это заявка, а не оплата: кондитер рассмотрит её и предложит окончательную цену и срок. Предварительная стоимость ниже — ориентир.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 grid-cols-1">
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-date">Дата события (необязательно)</label>
          <input id="sv-date" type="date" value={form.event_date} onChange={(e) => set('event_date', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
        </div>
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-part">Участников / гостей / порций</label>
          <input id="sv-part" type="number" min="1" max="500" value={form.participants} onChange={(e) => set('participants', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Например, 15" />
        </div>
      </div>

      {service.options.length > 0 && (
        <fieldset className="mt-4">
          <legend className="text-sm font-medium text-graphite">Дополнительные опции</legend>
          <div className="mt-2 space-y-2">
            {service.options.map((o, i) => (
              <label key={i} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm transition ${selected.includes(i) ? 'border-berry bg-berry-tint' : 'border-line bg-white'}`}>
                <input type="checkbox" checked={selected.includes(i)} onChange={() => toggleOption(i)} className="mt-0.5 accent-berry" aria-label={`Опция: ${o.name}`} />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-graphite">{o.name}</span>
                  <span className="float-right font-semibold text-berry">+{money(o.price_minor)}</span>
                  {o.note && <span className="mt-0.5 block text-xs text-warmgray">{o.note}</span>}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="mt-4">
        <label className="text-sm text-graphite-700" htmlFor="sv-wish">Пожелания: что нужно, где, для кого</label>
        <textarea id="sv-wish" required value={form.wish} onChange={(e) => set('wish', e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="Опишите задачу: программа, место, количество гостей, особые требования" />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3 grid-cols-1">
        {[1, 2, 3].map((n) => (
          <div key={n}>
            <label className="text-sm text-graphite-700" htmlFor={`sv-ref${n}`}>Референс {n} (ссылка)</label>
            <input id={`sv-ref${n}`} type="url" value={form[`ref${n}` as 'ref1']} onChange={(e) => set(`ref${n}` as 'ref1', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="https://…" />
          </div>
        ))}
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 grid-cols-1">
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-delivery">Способ получения</label>
          <select id="sv-delivery" value={form.delivery_method} onChange={(e) => set('delivery_method', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm">
            <option value="pickup">Самовывоз</option>
            <option value="courier">Доставка курьером</option>
            <option value="pickup_point">Пункт выдачи</option>
          </select>
        </div>
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-payment">Способ оплаты (после согласования)</label>
          <select id="sv-payment" value={form.payment_method_hint} onChange={(e) => set('payment_method_hint', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm">
            <option value="sbp">СБП (по QR/номеру)</option>
            <option value="card">Перевод на карту</option>
            <option value="cash">Наличные при передаче</option>
            <option value="other">Другое — обсудим</option>
          </select>
        </div>
        {form.delivery_method === 'courier' && (
          <>
            <div>
              <label className="text-sm text-graphite-700" htmlFor="sv-city">Город</label>
              <input id="sv-city" value={form.city} onChange={(e) => set('city', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
            <div>
              <label className="text-sm text-graphite-700" htmlFor="sv-addr">Адрес</label>
              <input id="sv-addr" value={form.address} onChange={(e) => set('address', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
            </div>
          </>
        )}
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-name">Контактное имя</label>
          <input id="sv-name" required value={form.contact_name} onChange={(e) => set('contact_name', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" />
        </div>
        <div>
          <label className="text-sm text-graphite-700" htmlFor="sv-phone">Телефон</label>
          <input id="sv-phone" required type="tel" value={form.contact_phone} onChange={(e) => set('contact_phone', e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm" placeholder="+7 …" />
        </div>
      </div>

      <div className="mt-4 rounded-xl bg-berry-tint p-3">
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-graphite-700">Предварительная стоимость</span>
          <span className="font-display text-xl font-bold text-berry">{money(presum)}</span>
        </div>
        <p className="mt-1 text-xs text-warmgray">
          Ориентир: базовая цена{service.options.length > 0 ? ' + выбранные опции' : ''}. Не окончательная — кондитер согласует итог в заявке.
        </p>
      </div>

      {err && <p className="mt-3 text-sm text-red-600" role="alert">{err}</p>}
      <button type="submit" disabled={busy} className="btn-primary mt-4 flex w-full items-center justify-center gap-2">
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Отправить заявку кондитеру
      </button>
    </form>
  );
}

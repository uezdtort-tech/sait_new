'use client';

// Мастерская кондитера (ТЗ §3.6): входящие заявки конструктора → собственное предложение,
// список отправленных предложений со статусами решений покупателя.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { ChefHat, Inbox, Loader2, Send } from 'lucide-react';

type InboxItem = {
  id: string; product_type: string; occasion: string | null; event_date: string | null; guests: number | null;
  weight_hint: string | null; tiers: number; estimate_minor: number | null; budget_min_minor: number | null;
  budget_max_minor: number | null; city: string | null; delivery_method: string; delivery_window: string | null;
  palette: string | null; inscription: string | null; decorations: { name?: string; position?: string; scale?: string; rotation?: number; description?: string }[];
  dietary: string | null; created_at: string; client_name: string; offers_total: number; my_offers: number;
};

const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('ru-RU') : null);
type MyOffer = { id: string; project_id: string; price_minor: number; composition: string | null; lead_days: number | null; status: string; created_at: string; product_type: string; occasion: string | null; project_status: string; client_name: string };

const DELIVERY_RU: Record<string, string> = { courier: 'доставка курьером', pickup: 'самовывоз', pickup_point: 'пункт выдачи' };
const OFFER_STATUS_RU: Record<string, string> = { sent: 'ждёт решения', accepted: 'принято', declined: 'отклонено', withdrawn: 'отозвано' };

export function Workshop() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'inbox' | 'offers'>('inbox');
  const [openId, setOpenId] = useState<string | null>(null);
  const [offer, setOffer] = useState({ price: '', lead_days: '', composition: '', delivery_terms: '', notes: '' });

  const inbox = useQuery({ queryKey: ['builder-inbox'], queryFn: () => apiGet<{ inbox: InboxItem[] }>('/api/builder/inbox') });
  const offers = useQuery({ queryKey: ['builder-my-offers'], queryFn: () => apiGet<{ offers: MyOffer[] }>('/api/builder/offers'), enabled: tab === 'offers' });

  const send = useMutation({
    mutationFn: (projectId: string) => apiPost<{ message: string }>('/api/builder/offers', {
      project_id: projectId,
      price_minor: Math.round(Number(offer.price) * 100),
      composition: offer.composition,
      lead_days: offer.lead_days ? Number(offer.lead_days) : undefined,
      delivery_terms: offer.delivery_terms || undefined,
      notes: offer.notes || undefined,
    }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        setOpenId(null);
        setOffer({ price: '', lead_days: '', composition: '', delivery_terms: '', notes: '' });
        qc.invalidateQueries({ queryKey: ['builder-inbox'] });
        qc.invalidateQueries({ queryKey: ['builder-my-offers'] });
      } else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  if (inbox.isLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка заявок…</p>;
  if (!inbox.data?.ok) return <p className="text-sm text-red-600">Не удалось загрузить заявки конструктора</p>;

  const items = inbox.data.data.inbox;

  return (
    <div>
      <div className="flex gap-2" role="tablist" aria-label="Разделы мастерской">
        {([['inbox', `Заявки (${items.length})`, Inbox], ['offers', 'Мои предложения', Send]] as const).map(([key, title, Icon]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium touch-target ${tab === key ? 'bg-berry text-white' : 'text-graphite-soft hover:bg-powder-soft'}`}>
            <Icon className="h-4 w-4" /> {title}
          </button>
        ))}
        <Link href="/cabinet/catalog" className="ml-auto inline-flex items-center gap-2 rounded-full border border-line px-4 py-2 text-sm text-graphite-soft hover:bg-powder-soft touch-target">
          <ChefHat className="h-4 w-4" /> Мой каталог
        </Link>
      </div>

      {tab === 'inbox' && (
        <div className="mt-4 space-y-3">
          {items.length === 0 && <p className="card p-6 text-center text-sm text-warmgray">Открытых заявок пока нет — они появятся, когда покупатели соберут проект в конструкторе.</p>}
          {items.map((p) => (
            <article key={p.id} className="card p-4" aria-label={`Заявка ${p.product_type}`}>
              <button className="w-full text-left" onClick={() => setOpenId((v) => (v === p.id ? null : p.id))} aria-expanded={openId === p.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-lg font-semibold text-graphite">{p.product_type}{p.occasion ? ` · ${p.occasion}` : ''}</h3>
                  {p.my_offers > 0 ? (
                    <span className="rounded-full bg-berry-tint px-3 py-1 text-xs font-medium text-berry">ваше предложение отправлено</span>
                  ) : (
                    <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-graphite-700">ждёт вашего предложения</span>
                  )}
                  <span className="text-xs text-warmgray">предложений по заявке: {p.offers_total} из 5</span>
                </div>
                <p className="mt-1 text-sm text-warmgray">
                  от {p.client_name} · {p.event_date ? `к ${fmtDate(p.event_date)} · ` : ''}{p.guests ? `${p.guests} гостей · ` : ''}
                  {p.weight_hint ? `${p.weight_hint}, ${p.tiers} ярус. · ` : ''}{p.city ? `${p.city}, ` : ''}{DELIVERY_RU[p.delivery_method]}
                </p>
                <p className="mt-1 text-sm text-graphite-soft">
                  {p.budget_min_minor ? `бюджет: ${money(p.budget_min_minor)} – ${money(p.budget_max_minor ?? p.budget_min_minor)} · ` : ''}
                  ориентир компонентов: {p.estimate_minor ? money(p.estimate_minor) : '—'}
                </p>
              </button>

              {openId === p.id && (
                <div className="mt-3 border-t border-line pt-3">
                  <p className="text-sm text-graphite-soft">
                    {[p.palette, p.inscription ? `надпись: «${p.inscription}»` : '', p.dietary ? `ограничения: ${p.dietary}` : '', p.delivery_window ? `окно: ${p.delivery_window}` : '']
                      .filter(Boolean).join(' · ') || 'Без особых пожеланий'}
                  </p>
                  {p.decorations.length > 0 && (
                    <p className="mt-1 text-sm text-graphite-soft">Декор: {p.decorations.map((d) => `${d.name ?? ''} (${d.position ?? ''}, ${d.scale ?? ''})`).join('; ')}</p>
                  )}
                  {p.my_offers === 0 && (
                    <div className="mt-3 grid gap-2 sm:grid-cols-2" aria-label="Форма предложения">
                      <input aria-label="Цена предложения, ₽" type="number" min="1" placeholder="Цена, ₽" className="input-base" value={offer.price} onChange={(e) => setOffer((f) => ({ ...f, price: e.target.value }))} />
                      <input aria-label="Срок изготовления, дней" type="number" min="0" placeholder="Срок изготовления, дней" className="input-base" value={offer.lead_days} onChange={(e) => setOffer((f) => ({ ...f, lead_days: e.target.value }))} />
                      <textarea aria-label="Состав и объём" placeholder="Состав, вес, что входит в цену" className="input-base sm:col-span-2" rows={2} value={offer.composition} onChange={(e) => setOffer((f) => ({ ...f, composition: e.target.value }))} />
                      <input aria-label="Условия доставки" placeholder="Условия доставки" className="input-base" value={offer.delivery_terms} onChange={(e) => setOffer((f) => ({ ...f, delivery_terms: e.target.value }))} />
                      <input aria-label="Уточнения" placeholder="Уточнения (необязательно)" className="input-base" value={offer.notes} onChange={(e) => setOffer((f) => ({ ...f, notes: e.target.value }))} />
                      <button onClick={() => send.mutate(p.id)} disabled={send.isPending || !offer.price || !offer.composition.trim()}
                        className="btn-primary sm:col-span-2" title="После отправки предложение нельзя менять задним числом">
                        {send.isPending ? 'Отправляем…' : 'Отправить предложение'}
                      </button>
                      <p className="text-xs text-warmgray sm:col-span-2">Предложение фиксируется как snapshot: цена, состав и срок не меняются задним числом (ТЗ §3.6). Правки — только новое предложение.</p>
                    </div>
                  )}
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {tab === 'offers' && (
        <div className="mt-4 space-y-3">
          {offers.isLoading && <p className="text-sm text-warmgray">Загрузка…</p>}
          {offers.data?.ok && offers.data.data.offers.length === 0 && <p className="card p-6 text-center text-sm text-warmgray">Вы ещё не отправляли предложений.</p>}
          {offers.data?.ok && offers.data.data.offers.map((o) => (
            <div key={o.id} className={`card p-4 ${o.status === 'accepted' ? 'border-berry' : ''}`} aria-label="Предложение">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-display text-lg font-semibold text-graphite">{o.product_type}{o.occasion ? ` · ${o.occasion}` : ''}</p>
                <p className="font-display text-xl font-semibold text-berry">{money(o.price_minor)}</p>
              </div>
              <p className="mt-1 text-sm text-graphite-soft">{o.composition}</p>
              <p className="mt-1 text-xs text-warmgray">
                покупатель: {o.client_name} · {OFFER_STATUS_RU[o.status] ?? o.status}
                {o.status === 'accepted' ? ' — заказ создан, он появится в разделе заказов' : ''}
                {' · '}{new Date(o.created_at).toLocaleDateString('ru-RU')}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

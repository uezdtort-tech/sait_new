'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { ClipboardList } from 'lucide-react';
import { apiGet, apiPost } from '@/lib/api-client';
import { OrderActions } from '@/components/order-actions';
import { ProductionSpecPanel } from '@/components/production-spec';
import { SettlementHistory } from '@/components/settlement-history';
import { OrderProgress } from '@/components/order-progress';
import { ReorderButton, type ReorderItem } from '@/components/reorder-button';
import { OrderServiceEco } from '@/components/order-service-eco';
import { MomentsPanel } from '@/components/moments-panel';
import { OrganizationPanel } from '@/components/organization-panel';
import { WorkshopDashboard } from '@/components/workshop-dashboard';

type CabinetUser = { name: string; roles: string[]; activeRole: string; permissions: string[] };
type Order = {
  id: string; status: string; total_minor: number; counterparty: string; my_role: string; created_at: string;
  payment_method_hint: string | null; kind: 'cart' | 'service';
  has_production_spec?: boolean;
  fulfilment_photos?: { url: string; alt: string }[] | null;
  service_request?: { base_price_minor?: number; event_date?: string | null; participants?: number | null; wish?: string; ref_urls?: string[]; selected_options?: { name: string; price_minor: number; note?: string }[]; agreed_terms?: string; agreed_lead?: string; agreed_message?: string } | null;
  proposal?: { price_minor: number; lead_note: string | null; terms: string; message: string | null; status: string; created_at: string } | null;
  items?: ReorderItem[] | null;
  has_review?: boolean;
  org_id?: string | null; org_name?: string | null;
  assigned_user_id?: string | null; assigned_name?: string | null;
};

const STATUS_LABELS: Record<string, string> = {
  requested: 'Заявка отправлена', negotiating: 'Согласование условий', confirmed: 'Заказ подтверждён',
  new: 'Новый', awaiting_payment: 'Ожидает оплаты', payment_reported: 'Заявлен перевод', payment_confirmed: 'Оплата подтверждена',
  in_progress: 'В производстве', ready: 'Готов', delivering: 'Доставка', completed: 'Завершён', cancelled: 'Отменён', disputed: 'Спор', rejected: 'Отклонён',
};

const STATUS_STYLES: Record<string, string> = {
  requested: 'bg-amber-100 text-amber-800', negotiating: 'bg-amber-100 text-amber-800', confirmed: 'bg-sky-100 text-sky-800',
  new: 'bg-milk-deep text-graphite-soft', awaiting_payment: 'bg-amber-100 text-amber-800', payment_reported: 'bg-amber-100 text-amber-800',
  payment_confirmed: 'bg-sky-100 text-sky-800', in_progress: 'bg-sky-100 text-sky-800', ready: 'bg-emerald-100 text-emerald-800',
  delivering: 'bg-sky-100 text-sky-800', completed: 'bg-emerald-100 text-emerald-800', cancelled: 'bg-stone-200 text-stone-600',
  disputed: 'bg-red-100 text-red-800', rejected: 'bg-stone-200 text-stone-600',
};

export function CabinetDashboard({ user, orders, loyaltyPoints, myProductsCount, unreadNotifications, earnings }: {
  user: CabinetUser; orders: Order[]; loyaltyPoints: number; myProductsCount: number; unreadNotifications: number;
  earnings?: { earned: number; done: number };
}) {
  const qc = useQueryClient();
  const [openSpecId, setOpenSpecId] = useState<string | null>(null);
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);

  const isConditer = user.roles.includes('conditer') || user.roles.includes('studio');
  const canConfirmPayment = user.permissions.includes('orders.confirm_payment');

  async function paymentAction(orderId: string, action: 'report' | 'confirm', extra?: unknown) {
    setBusyId(orderId);
    const res = action === 'report' ? await apiPost<{ message: string }>(`/api/orders/${orderId}/payment/report`, extra ?? {}) : await apiPost<{ message: string }>(`/api/orders/${orderId}/payment/confirm`, extra ?? {});
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function statusAction(orderId: string, status: string, note?: string, extras?: { fulfilment_photos?: { url: string; alt: string }[] }) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/status`, { status, note, ...extras });
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function disputeAction(orderId: string, category: string, reason: string) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/dispute`, { category, reason });
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function submitReview(orderId: string, review: { rating: number; text: string }) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/review`, review);
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  // Согласование заявки на услугу: контроффер кондитера / решение покупателя
  async function negotiateAction(orderId: string, p: { price_rub: string; lead_note: string; terms: string; message: string }) {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/negotiate`, p);
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function proposalDecision(orderId: string, action: 'accept' | 'decline') {
    setBusyId(orderId);
    const res = await apiPost<{ message: string }>(`/api/orders/${orderId}/proposal/decision`, { action });
    setBusyId(null);
    if (res.ok) {
      toast.success(res.data.message);
      qc.invalidateQueries();
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-graphite">Личный кабинет</h1>
          <p className="text-sm text-graphite-soft">{user.name} · роли: {user.roles.join(', ')} · активный контекст: {user.activeRole}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-sm">
          {isConditer && (
            <Link href="/cabinet/catalog" className="rounded-lg bg-berry px-4 py-2 font-medium text-white hover:bg-berry-deep touch-target">Мой каталог ({myProductsCount})</Link>
          )}
          <Link href="/loyalty" className="rounded-lg border border-berry px-4 py-2 font-medium text-berry-deep hover:bg-berry-tint touch-target">Бонусы: {loyaltyPoints}</Link>
          {isConditer && earnings && (
            <span className="rounded-lg border border-emerald-500 bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-800" title="Сумма завершённых заказов — прямые расчёты с покупателями">
              Заработано: {new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(earnings.earned / 100)} · завершённых заказов: {earnings.done}
            </span>
          )}
          <Link href="/my-projects" className="rounded-lg border border-line px-4 py-2 font-medium text-graphite hover:bg-powder-soft touch-target">Мои проекты (конструктор)</Link>
          <Link href="/cabinet/wishes" className="rounded-lg border border-berry px-4 py-2 font-medium text-berry-deep hover:bg-berry-tint touch-target">Мои желания</Link>
          {unreadNotifications > 0 && (
            <Link href="/cabinet/notifications" className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-2 font-medium text-amber-800 touch-target">
              Уведомления: {unreadNotifications}
            </Link>
          )}
        </div>
      </header>

      <section className="mt-8" aria-labelledby="orders-title">
        <h2 id="orders-title" className="text-xl font-semibold text-graphite">Заказы</h2>
        {orders.length === 0 ? (
          <div className="mt-4 rounded-xl border border-line bg-card p-6 text-sm text-graphite-soft">
            Заказов пока нет. <Link href="/catalog" className="text-berry hover:underline">Найдите изделие в каталоге</Link> или создайте индивидуальный проект.
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {orders.map((o) => {
              const sr = o.kind === 'service' ? o.service_request : null;
              const agreed = o.status !== 'requested' && o.status !== 'negotiating' && sr?.agreed_terms;
              return (
              <article key={o.id} className="rounded-xl border border-line bg-card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-graphite">
                      {o.kind === 'service' && <span className="mr-2 inline-block rounded-full bg-berry-tint px-2 py-0.5 text-[11px] font-medium text-berry">Услуга</span>}
                      Заказ <span className="font-mono text-xs text-warmgray">{o.id.slice(0, 8)}</span> · {o.counterparty}
                    </p>
                    <p className="text-sm text-graphite-soft">
                      {new Date(o.created_at).toLocaleString('ru-RU')} · {o.my_role === 'client' ? 'вы покупатель' : 'вы исполнитель'}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className={`rounded-full px-3 py-1 text-xs font-medium ${STATUS_STYLES[o.status] ?? 'bg-milk-deep'}`}>{STATUS_LABELS[o.status] ?? o.status}</span>
                    {o.kind === 'service' && ['requested', 'negotiating'].includes(o.status) && (
                      <span className="text-sm text-warmgray" title="Предварительная стоимость — не окончательная">предв. {new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(o.total_minor / 100)}</span>
                    )}
                    {!['requested', 'negotiating'].includes(o.status) && (
                      <span className="font-bold text-graphite">{new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format(o.total_minor / 100)}</span>
                    )}
                    {/* Повтор заказа: покупатель товарного заказа кладёт тот же состав в корзину */}
                    {o.my_role === 'client' && o.kind === 'cart' && o.items && o.items.length > 0 && (
                      <ReorderButton items={o.items} />
                    )}
                  </div>
                </div>
                {/* Состав заказа: обе стороны видят, что именно заказано (параметры изготовления — исполнителю) */}
                {(o.items ?? []).length > 0 && (
                  <ul className="mt-3 space-y-1 rounded-xl bg-milk-deep p-3 text-sm" aria-label="Состав заказа">
                    {(o.items ?? []).map((it, i) => (
                      <li key={i} className="flex items-baseline justify-between gap-3">
                        <span className="min-w-0 text-graphite">{it.title} <span className="text-warmgray">× {it.qty}</span></span>
                        <span className="shrink-0 text-graphite-soft">{new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 0 }).format((it.priceMinor ?? 0) * (it.qty ?? 0) / 100)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <OrderProgress status={o.status} kind={o.kind} />
                {/* Производственная спецификация (конструктор): снимок, этапы, изменения */}
                {o.has_production_spec && (
                  <div className="mt-3">
                    <button
                      onClick={() => setOpenSpecId(openSpecId === o.id ? null : o.id)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-berry-tint px-3 py-1.5 text-xs font-semibold text-berry hover:bg-berry hover:text-white touch-target"
                      aria-expanded={openSpecId === o.id}
                    >
                      <ClipboardList className="h-3.5 w-3.5" aria-hidden />
                      {openSpecId === o.id ? 'Скрыть производственную спецификацию' : 'Производственная спецификация заказа'}
                    </button>
                    {openSpecId === o.id && <ProductionSpecPanel orderId={o.id} />}
                  </div>
                )}
                {sr && (
                  <div className="mt-3 rounded-xl bg-milk-deep p-3 text-sm text-graphite-soft">
                    {sr.wish && <p className="whitespace-pre-line"><strong className="text-graphite">Пожелания:</strong> {sr.wish}</p>}
                    {(sr.event_date || sr.participants) && (
                      <p className="mt-1">
                        {sr.event_date && <>Дата: {new Date(sr.event_date).toLocaleDateString('ru-RU')}. </>}
                        {sr.participants && <>Участников/порций: {sr.participants}</>}
                      </p>
                    )}
                    {sr.selected_options && sr.selected_options.length > 0 && (
                      <p className="mt-1">Опции: {sr.selected_options.map((op) => op.name).join(', ')}</p>
                    )}
                    {sr.ref_urls && sr.ref_urls.length > 0 && (
                      <p className="mt-1">
                        Референсы:{' '}
                        {sr.ref_urls.map((u, i) => (
                          <span key={i}>{i > 0 && ', '}<a href={u} target="_blank" rel="noreferrer" className="text-berry hover:underline">ссылка {i + 1}</a></span>
                        ))}
                      </p>
                    )}
                    {agreed && (
                      <p className="mt-2 border-t border-line pt-2"><strong className="text-graphite">Согласованные условия:</strong> {sr.agreed_terms}{sr.agreed_lead ? ` · срок: ${sr.agreed_lead}` : ''}</p>
                    )}
                  </div>
                )}
                <div className="mt-3">
                  <OrderActions
                    order={o}
                    busy={busyId === o.id}
                    myRole={o.my_role as 'client' | 'conditer'}
                    canConfirmPayment={canConfirmPayment}
                    onReportPayment={(comment) => paymentAction(o.id, 'report', { comment })}
                    onConfirmPayment={(note) => paymentAction(o.id, 'confirm', { note })}
                    onStatus={(status, note, extras) => statusAction(o.id, status, note, extras)}
                    onReview={(review) => submitReview(o.id, review)}
                    onOpenDispute={(category, reason) => disputeAction(o.id, category, reason)}
                    onNegotiate={(p) => negotiateAction(o.id, p)}
                    onProposalDecision={(action) => proposalDecision(o.id, action)}
                  />
                  {o.status === 'completed' && (
                    <OrderServiceEco orderId={o.id} myRole={o.my_role as 'client' | 'conditer'} />
                  )}
                  {['payment_reported', 'payment_confirmed', 'in_progress', 'ready', 'delivering', 'completed', 'disputed'].includes(o.status) && (
                    <SettlementHistory orderId={o.id} />
                  )}
                </div>
              </article>
              );
            })}
          </div>
        )}
      </section>

      <MomentsPanel />

      <OrganizationPanel />

      <WorkshopDashboard />
    </div>
  );
}

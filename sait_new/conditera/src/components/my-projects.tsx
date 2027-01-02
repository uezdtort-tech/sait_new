'use client';

// Мои проекты конструктора: список, детали, предложения исполнителей.
// Принятие предложения фиксирует коммерческий snapshot (ТЗ §3.6) и создаёт заказ.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import Link from 'next/link';
import { apiGet, apiPatch, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';

type Project = { id: string; status: string; product_type: string; occasion: string | null; event_date: string | null; guests: number | null; weight_hint: string | null; estimate_minor: number | null; budget_min_minor: number | null; budget_max_minor: number | null; created_at: string; offers_waiting: number; order_id?: string | null; order_number?: string | null };
type TechSummary = {
  final_weight_g?: number | null;
  recipes?: { recipe_id: string; title: string; output_g: number; target_g: number; factor: number; output_confirmed?: boolean }[] | null;
  ingredients?: { name: string; amount: string }[] | null;
  stages_count?: number | null;
  allergens?: string[] | null;
  warnings?: string[] | null;
};
type Offer = { id: string; price_minor: number; composition: string | null; lead_days: number | null; delivery_terms: string | null; notes: string | null; status: string; created_at: string; conditer_name: string; conditer_city: string | null; tech?: TechSummary | null };
type Detail = {
  project: Project & { decorations: { component_id?: string; name?: string; position?: string; scale?: string; rotation?: number; description?: string }[]; inscription: string | null; palette: string | null; delivery_method: string; city: string | null; address: string | null; dietary: string | null; comment: string | null; order_id: string | null };
  offers: Offer[];
  components: { id: string; name: string; kind: string }[];
};

const STATUS_RU: Record<string, string> = {
  draft: 'черновик', submitted: 'отправлен кондитерам', offer_received: 'есть предложения',
  accepted: 'принят — заказ создан', declined: 'отклонён', completed: 'завершён', cancelled: 'отменён',
};
const KIND_RU: Record<string, string> = { shape: 'форма', base: 'основа', filling: 'начинка', soaking: 'пропитка', coating: 'покрытие', style: 'стиль', decor: 'декор' };
const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString('ru-RU') : null);

export function MyProjects() {
  const qc = useQueryClient();
  const [openId, setOpenId] = useState<string | null>(null);
  const [contact, setContact] = useState({ name: '', phone: '' });
  const list = useQuery({ queryKey: ['my-projects'], queryFn: () => apiGet<{ projects: Project[] }>('/api/builder/projects'), refetchInterval: 15000 });
  const detail = useQuery({
    queryKey: ['my-project', openId],
    queryFn: () => apiGet<Detail>(`/api/builder/projects/${openId}`),
    enabled: !!openId,
  });

  const decide = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'decline' }) =>
      apiPost<{ message: string }>(`/api/builder/offers/${id}/decision`, { action, contact_name: contact.name || undefined, contact_phone: contact.phone || undefined }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(res.data.message);
        qc.invalidateQueries({ queryKey: ['my-projects'] });
        qc.invalidateQueries({ queryKey: ['my-project', openId] });
      } else toast.error(res.error?.message ?? 'Ошибка');
    },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiPatch<{ message: string }>(`/api/builder/projects/${id}`, { action: 'cancel' }),
    onSuccess: (res) => {
      if (res.ok) { toast.success('Проект отменён'); qc.invalidateQueries({ queryKey: ['my-projects'] }); }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  if (list.isLoading) return <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>;
  if (!list.data?.ok) return <p className="text-sm text-red-600">Не удалось загрузить проекты</p>;

  const projects = list.data.data.projects;

  return (
    <div className="space-y-4">
      {projects.length === 0 && (
        <div className="card p-6 text-center">
          <p className="text-sm text-graphite-soft">У вас пока нет проектов из конструктора.</p>
          <Link href="/constructor" className="btn-primary mt-3 inline-flex">Собрать торт в конструкторе</Link>
        </div>
      )}
      {projects.map((p) => (
        <article key={p.id} className="card p-4" aria-label={`Проект ${p.product_type}`}>
          <button className="w-full text-left" onClick={() => setOpenId((v) => (v === p.id ? null : p.id))} aria-expanded={openId === p.id}>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-lg font-semibold text-graphite">{p.product_type}{p.occasion ? ` · ${p.occasion}` : ''}</h3>
              <span className="rounded-full px-3 py-1 text-xs font-medium bg-berry-tint text-berry">{STATUS_RU[p.status] ?? p.status}</span>
              {p.offers_waiting > 0 && <span className="rounded-full px-3 py-1 text-xs font-semibold bg-berry text-white">предложений: {p.offers_waiting}</span>}
              {p.order_id && <span className="rounded-full px-3 py-1 text-xs font-medium bg-powder-soft text-graphite">заказ {p.order_number ?? ''} — в кабинете</span>}
            </div>
            <p className="mt-1 text-sm text-warmgray">
              {p.event_date ? `к ${fmtDate(p.event_date)} · ` : ''}{p.guests ? `${p.guests} гостей · ` : ''}{p.weight_hint ? `${p.weight_hint} · ` : ''}
              ориентир: {p.estimate_minor != null ? money(p.estimate_minor) : '—'} · создан {new Date(p.created_at).toLocaleDateString('ru-RU')}
            </p>
          </button>

          {openId === p.id && (
            <div className="mt-4 border-t border-line pt-4">
              {detail.isLoading && <p className="text-sm text-warmgray">Загружаем детали…</p>}
              {detail.data?.ok && (() => {
                const d = detail.data.data;
                return (
                  <>
                    <p className="text-sm text-graphite-soft">
                      {[d.project.palette, d.project.inscription ? `надпись: «${d.project.inscription}»` : '', d.project.dietary ? `ограничения: ${d.project.dietary}` : '']
                        .filter(Boolean).join(' · ') || 'Дополнительных пожеланий нет'}
                    </p>
                    {d.project.decorations.length > 0 && (
                      <ul className="mt-2 space-y-1 text-sm text-graphite-soft" aria-label="Декоративные элементы">
                        {d.project.decorations.map((dec, i) => {
                          const name = d.components.find((c) => c.id === dec.component_id)?.name ?? dec.name;
                          return <li key={i}>• {name ?? 'элемент'} — {dec.position ?? ''}, {dec.scale ?? ''}, поворот {dec.rotation ?? 0}°{dec.description ? `: ${dec.description}` : ''}</li>;
                        })}
                      </ul>
                    )}
                    {d.project.order_id && (
                      <p className="mt-2 rounded-xl bg-berry-tint p-3 text-sm text-graphite">
                        Проект превращён в заказ — его этапы, оплата и передача ведутся в разделе «Заказы» кабинета.
                      </p>
                    )}

                    <h4 className="mt-4 text-sm font-semibold text-graphite">Предложения исполнителей ({d.offers.length})</h4>
                    <div className="mt-2 space-y-3">
                      {d.offers.length === 0 && <p className="text-sm text-warmgray">Пока предложений нет — кондитеры видят вашу заявку в своей мастерской.</p>}
                      {d.offers.map((o) => (
                        <div key={o.id} className={`rounded-xl border p-3 ${o.status === 'accepted' ? 'border-berry bg-berry-tint/40' : 'border-line'}`}>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-sm font-semibold text-graphite">{o.conditer_name}{o.conditer_city ? ` · ${o.conditer_city}` : ''}</p>
                            <p className="font-display text-xl font-semibold text-berry">{money(o.price_minor)}</p>
                          </div>
                          <p className="mt-1 text-sm text-graphite-soft">{o.composition}</p>
                          {o.tech && o.tech.recipes && o.tech.recipes.length > 0 && (
                            <div className="mt-2 rounded-xl bg-milk p-3 text-sm" aria-label="Что именно вам изготовят">
                              <p className="text-xs font-semibold uppercase tracking-wide text-warmgray">Технологическая карта предложения</p>
                              <ul className="mt-1.5 space-y-0.5">
                                {o.tech.recipes.map((r) => (
                                  <li key={r.recipe_id} className="text-graphite">{r.title} <span className="text-xs text-warmgray">· в изделии {r.target_g} г</span></li>
                                ))}
                              </ul>
                              {o.tech.ingredients && o.tech.ingredients.length > 0 && (
                                <p className="mt-1 text-xs text-warmgray">Ингредиентов в расчёте: {o.tech.ingredients.length}{o.tech.stages_count ? ` · этапов технологии: ${o.tech.stages_count}` : ''}</p>
                              )}
                              {o.tech.final_weight_g ? <p className="text-xs text-warmgray">Вес изделия: {o.tech.final_weight_g} г</p> : null}
                              {o.tech.allergens && o.tech.allergens.length > 0 && (
                                <p className="mt-1 text-xs"><span className="text-warmgray">Аллергены: </span>{o.tech.allergens.map((a) => (
                                  <span key={a} className="mr-1 inline-block rounded-full bg-red-50 px-2 py-0.5 text-red-800">{a}</span>
                                ))}</p>
                              )}
                              {o.tech.warnings && o.tech.warnings.length > 0 && (
                                <div className="mt-1.5 rounded-lg bg-amber-50 p-2 text-xs text-graphite-soft" role="note">
                                  {o.tech.warnings.map((w, i) => <p key={i}>{w}</p>)}
                                </div>
                              )}
                            </div>
                          )}
                          <p className="mt-1 text-xs text-warmgray">
                            {o.lead_days ? `изготовление: ${o.lead_days} дн. · ` : ''}{o.delivery_terms ?? 'условия доставки по договорённости'}
                            {o.notes ? ` · ${o.notes}` : ''}
                          </p>
                          {o.status === 'sent' ? (
                            <div className="mt-2 flex flex-wrap items-end gap-2">
                              <input aria-label="Контактное имя для заказа" placeholder="Имя для заказа" className="input-base !w-auto flex-1 min-w-40" value={contact.name} onChange={(e) => setContact((c) => ({ ...c, name: e.target.value }))} />
                              <input aria-label="Контактный телефон" placeholder="Телефон" className="input-base !w-auto flex-1 min-w-40" value={contact.phone} onChange={(e) => setContact((c) => ({ ...c, phone: e.target.value }))} />
                              <button onClick={() => decide.mutate({ id: o.id, action: 'accept' })} disabled={decide.isPending} className="btn-primary !min-h-10">Принять</button>
                              <button onClick={() => decide.mutate({ id: o.id, action: 'decline' })} disabled={decide.isPending} className="btn-secondary !min-h-10">Отклонить</button>
                            </div>
                          ) : (
                            <p className="mt-2 text-xs font-medium text-graphite-soft">
                              {o.status === 'accepted' ? 'принято — snapshot зафиксирован' : o.status === 'declined' ? 'отклонено' : 'отозвано'}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>

                    {!d.project.order_id && ['submitted', 'offer_received'].includes(d.project.status) && (
                      <button onClick={() => cancel.mutate(p.id)} disabled={cancel.isPending} className="mt-3 text-sm text-warmgray underline hover:text-berry">
                        Отменить проект
                      </button>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </article>
      ))}
    </div>
  );
}


'use client';

// Панель администратора: пользователи и роли, словарь конструктора, модерация каталога, аудит.
// Все действия — серверные API с правами admin.panel / users.grant_role / users.suspend / catalog.moderate / audit.read.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiDelete, apiGet, apiPatch, apiPost } from '@/lib/api-client';
import { money } from '@/lib/money';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { DisputeResolveForm } from '@/components/dispute-resolve-form';

type AdminUser = { id: string; display_name: string; city: string | null; account_state: string; active_role_context: string | null; created_at: string; roles: string[] };
type Role = { slug: string; title: string };
type Comp = { id: string; kind: string; slug: string; name: string; description: string | null; price_minor: number; price_unit: string; allergens: string[]; is_active: boolean; sort: number; linked_cards?: number; linked_ready_cards?: number; has_tariff?: boolean };
type LinkRow = { recipe_id: string; title: string; conditer_name: string | null; output_g: number | null; moderation_state: string; is_public: boolean; linked_at: string };
type LinkCandidate = { recipe_id: string; title: string; conditer_name: string | null; output_g: number | null; moderation_state: string };
type LinksPayload = { component: Comp; links: LinkRow[]; candidates: LinkCandidate[]; linkable: boolean };
type AuditRow = { id: number; action: string; target_type: string | null; target_id: string | null; created_at: string; actor: string | null; meta: unknown };
type Pending = { id: string; title: string; price_minor: number; conditer_name: string; created_at: string };
type Dispute = { id: string; order_id: string; order_number: string; category: string; reason: string; status: string; resolution: string | null; created_at: string; opened_by_name: string; client_name: string; conditer_name: string; total_minor: number; order_status: string };

const KIND_RU: Record<string, string> = { shape: 'форма', base: 'основа', filling: 'начинка', soaking: 'пропитка', coating: 'покрытие', style: 'стиль', decor: 'декор' };

export function AdminPanel() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'users' | 'dictionary' | 'moderation' | 'audit' | 'disputes' | 'health'>('users');
  const [q, setQ] = useState('');
  const [newComp, setNewComp] = useState({ kind: 'decor', name: '', slug: '', price: '', unit: 'fixed' });
  const [dictFilter, setDictFilter] = useState<'all' | 'no_card' | 'no_tariff'>('all');
  const [linksComp, setLinksComp] = useState<Comp | null>(null);
  const [cardQuery, setCardQuery] = useState('');

  const users = useQuery({ queryKey: ['admin-users', q], queryFn: () => apiGet<{ users: AdminUser[]; all_roles: Role[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`), enabled: tab === 'users' });
  const comps = useQuery({ queryKey: ['admin-comps'], queryFn: () => apiGet<{ components: Comp[] }>('/api/admin/cake-components'), enabled: tab === 'dictionary' });
  const links = useQuery({
    queryKey: ['admin-links', linksComp?.id, cardQuery],
    queryFn: () => apiGet<LinksPayload>(`/api/admin/cake-components/${linksComp!.id}/recipes?q=${encodeURIComponent(cardQuery)}`),
    enabled: tab === 'dictionary' && !!linksComp,
  });
  const moderation = useQuery({ queryKey: ['admin-moderation'], queryFn: () => apiGet<{ pending: Pending[] }>('/api/admin/panel?kind=moderation'), enabled: tab === 'moderation' });
  const audit = useQuery({ queryKey: ['admin-audit'], queryFn: () => apiGet<{ audit: AuditRow[] }>('/api/admin/panel?kind=audit'), enabled: tab === 'audit' });
  const disputes = useQuery({ queryKey: ['admin-disputes'], queryFn: () => apiGet<{ disputes: Dispute[] }>('/api/admin/disputes?status=open'), enabled: tab === 'disputes' });
  const disputeAction = useMutation({
    mutationFn: (p: { id: string; action: 'favor_client' | 'favor_conditer' | 'resume'; resolution: string }) =>
      apiPost<{ message: string; order_status: string }>(`/api/admin/disputes/${p.id}/resolve`, { action: p.action, resolution: p.resolution }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['admin-disputes'] }); }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  const usersAction = useMutation({
    mutationFn: (payload: { action: string; user_id: string; role?: string }) => apiPost<{ message: string }>('/api/admin/users', payload),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['admin-users'] }); }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });
  const compAction = useMutation({
    mutationFn: (p: { type: 'create'; body: typeof newComp } | { type: 'toggle'; id: string; is_active: boolean } | { type: 'price'; id: string; price_minor: number } | { type: 'link'; compId: string; recipeId: string; remove?: boolean }) =>
      p.type === 'create'
        ? apiPost<{ message: string }>('/api/admin/cake-components', {
            kind: p.body.kind, name: p.body.name, slug: p.body.slug || p.body.name,
            price_rub: p.body.price || '0', price_unit: p.body.unit,
          })
        : p.type === 'toggle'
          ? apiPatch<{ message: string }>(`/api/admin/cake-components/${p.id}`, { is_active: p.is_active })
          : p.type === 'price'
            ? apiPatch<{ message: string }>(`/api/admin/cake-components/${p.id}`, { price_rub: String(p.price_minor / 100) })
            : p.remove
              ? apiDelete<{ message: string }>(`/api/admin/cake-components/${p.compId}/recipes?recipe_id=${p.recipeId}`)
              : apiPost<{ message: string }>(`/api/admin/cake-components/${p.compId}/recipes`, { recipe_id: p.recipeId }),
    onSuccess: (res: { ok: boolean; data?: { message?: string }; error?: { message: string } }) => {
      if (res.ok) {
        toast.success(res.data?.message ?? 'Готово');
        qc.invalidateQueries({ queryKey: ['admin-comps'] });
        qc.invalidateQueries({ queryKey: ['admin-links'] });
      }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });
  const moderationAction = useMutation({
    mutationFn: (p: { product_id: string; action: 'approve' | 'hide' }) => apiPost<{ message: string }>('/api/admin/panel', p),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['admin-moderation'] }); }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  const allRoles = users.data?.ok ? users.data.data.all_roles : [];
  const TABS = [['users', 'Пользователи'], ['dictionary', 'Словарь конструктора'], ['moderation', 'Модерация'], ['disputes', 'Споры'], ['audit', 'Аудит'], ['health', 'Центр качества']] as const;

  return (
    <div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Разделы админ-панели">
        {TABS.map(([key, title]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`rounded-full px-4 py-2 text-sm font-medium touch-target ${tab === key ? 'bg-berry text-white' : 'text-graphite-soft hover:bg-powder-soft'}`}>{title}</button>
        ))}
      </div>

      {tab === 'users' && (
        <div className="mt-4">
          <input role="searchbox" aria-label="Поиск пользователей" placeholder="Поиск по имени или городу…" className="input-base max-w-md"
            value={q} onChange={(e) => setQ(e.target.value)} />
          {users.isLoading && <p className="mt-3 flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}
          <div className="mt-3 space-y-2">
            {users.data?.ok && users.data.data.users.map((u) => (
              <div key={u.id} className="card p-3" aria-label={`Пользователь ${u.display_name}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-graphite">{u.display_name}</p>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${u.account_state === 'active' ? 'bg-berry-tint text-berry' : 'bg-red-50 text-red-700'}`}>
                    {u.account_state === 'active' ? 'активен' : 'заблокирован'}
                  </span>
                  <span className="text-xs text-warmgray">{u.city ?? ''} · {new Date(u.created_at).toLocaleDateString('ru-RU')}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {u.roles.map((r) => (
                    <span key={r} className="chip !py-1 text-xs">
                      {r}
                      <button aria-label={`Снять роль ${r}`} className="text-warmgray hover:text-berry" onClick={() => usersAction.mutate({ action: 'revoke', user_id: u.id, role: r })}>✕</button>
                    </span>
                  ))}
                  {u.roles.length === 0 && <span className="text-xs text-warmgray">ролей нет</span>}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select aria-label={`Назначить роль для ${u.display_name}`} className="input-base !w-auto text-sm" defaultValue="" onChange={(e) => { if (e.target.value) { usersAction.mutate({ action: 'grant', user_id: u.id, role: e.target.value }); e.target.value = ''; } }}>
                    <option value="">назначить роль…</option>
                    {allRoles.map((r) => <option key={r.slug} value={r.slug}>{r.title || r.slug}</option>)}
                  </select>
                  {u.account_state === 'active'
                    ? <button onClick={() => usersAction.mutate({ action: 'suspend', user_id: u.id })} className="text-xs text-red-700 underline hover:no-underline">заблокировать</button>
                    : <button onClick={() => usersAction.mutate({ action: 'activate', user_id: u.id })} className="text-xs text-berry underline hover:no-underline">разблокировать</button>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'dictionary' && (
        <div className="mt-4">
          <div className="card p-4 grid gap-2 sm:grid-cols-6 grid-cols-1" aria-label="Новая позиция словаря">
            <select aria-label="Тип позиции" className="input-base" value={newComp.kind} onChange={(e) => setNewComp((c) => ({ ...c, kind: e.target.value }))}>
              {Object.entries(KIND_RU).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
            <input aria-label="Название позиции" placeholder="Название" className="input-base sm:col-span-2" value={newComp.name} onChange={(e) => setNewComp((c) => ({ ...c, name: e.target.value }))} />
            <input aria-label="Цена позиции" type="number" min="0" placeholder="Цена, ₽" className="input-base" value={newComp.price} onChange={(e) => setNewComp((c) => ({ ...c, price: e.target.value }))} />
            <select aria-label="Единица цены" className="input-base" value={newComp.unit} onChange={(e) => setNewComp((c) => ({ ...c, unit: e.target.value }))}>
              <option value="fixed">за элемент</option>
              <option value="per_kg">за кг</option>
            </select>
            <button onClick={() => compAction.mutate({ type: 'create', body: newComp })} disabled={!newComp.name.trim()} className="btn-primary !min-h-10">Добавить</button>
          </div>
          {/* Покрытие библиотеки: компоненты без производственной карты / без коммерческого тарифа */}
          <div className="mt-3 flex flex-wrap items-center gap-2" role="group" aria-label="Фильтры покрытия библиотеки">
            {([['all', 'Все позиции'], ['no_card', 'Без карты (согласование)'], ['no_tariff', 'Без тарифа']] as const).map(([key, title]) => (
              <button key={key} onClick={() => setDictFilter(key)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium touch-target ${dictFilter === key ? 'bg-berry text-white' : 'bg-powder text-graphite-soft hover:bg-powder-soft'}`}>
                {title}
              </button>
            ))}
            {comps.data?.ok && (
              <span className="text-xs text-warmgray">
                позиций: {comps.data.data.components.length} · без карты: {comps.data.data.components.filter((c) => c.kind === 'filling' && (c.linked_ready_cards ?? 0) === 0).length} · без тарифа: {comps.data.data.components.filter((c) => !c.has_tariff).length}
              </span>
            )}
          </div>
          {comps.isLoading && <p className="mt-3 flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}
          <div className="mt-3 overflow-x-auto">
            {comps.data?.ok && (() => {
              const all = comps.data.data.components;
              const visible = all.filter((c) => dictFilter === 'all' || (dictFilter === 'no_tariff' && !c.has_tariff) || (dictFilter === 'no_card' && c.kind === 'filling' && (c.linked_ready_cards ?? 0) === 0));
              return (
              <table className="w-full min-w-160 text-sm" aria-label="Словарь конструктора">
                <thead>
                  <tr className="text-left text-xs text-warmgray uppercase">
                    <th className="p-2">Тип</th><th className="p-2">Название</th><th className="p-2">Цена</th><th className="p-2">Ед.</th><th className="p-2">Карты</th><th className="p-2">Прямой заказ</th><th className="p-2">Активна</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((c) => {
                    const directStatus = c.kind !== 'filling'
                      ? (c.has_tariff ? { label: 'тариф задан', cls: 'bg-berry-tint text-berry' } : { label: 'нет тарифа — согласование', cls: 'bg-amber-50 text-amber-800' })
                      : (c.linked_ready_cards ?? 0) === 0
                        ? { label: 'нет карты — согласование', cls: 'bg-amber-50 text-amber-800' }
                        : !c.has_tariff
                          ? { label: 'нет тарифа — согласование', cls: 'bg-amber-50 text-amber-800' }
                          : { label: 'доступен', cls: 'bg-berry-tint text-berry' };
                    return (
                    <tr key={c.id} className={`border-t border-line ${linksComp?.id === c.id ? 'bg-berry-tint/30' : ''}`}>
                      <td className="p-2 text-warmgray">{KIND_RU[c.kind] ?? c.kind}</td>
                      <td className="p-2 font-medium text-graphite">{c.name}</td>
                      <td className="p-2">
                        <input aria-label={`Цена ${c.name}`} type="number" defaultValue={c.price_minor / 100} className="input-base !w-24 !py-1"
                          onBlur={(e) => { const v = Math.round(Number(e.target.value) * 100); if (v !== c.price_minor && v >= 0) compAction.mutate({ type: 'price', id: c.id, price_minor: v }); }} />
                      </td>
                      <td className="p-2 text-warmgray">{c.price_unit === 'per_kg' ? 'за кг' : 'за элемент'}</td>
                      <td className="p-2">
                        {c.kind === 'filling' ? (
                          <button aria-label={`Карты позиции ${c.name}`} onClick={() => { setLinksComp(linksComp?.id === c.id ? null : c); setCardQuery(''); }}
                            className={`rounded-full px-3 py-1 text-xs font-medium ${linksComp?.id === c.id ? 'bg-berry text-white' : 'bg-powder text-graphite hover:bg-powder-soft'}`}>
                            {(c.linked_ready_cards ?? 0) > 0 ? `${c.linked_ready_cards} привяз.` : 'привязать'}
                          </button>
                        ) : <span className="text-xs text-warmgray">—</span>}
                      </td>
                      <td className="p-2"><span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${directStatus.cls}`}>{directStatus.label}</span></td>
                      <td className="p-2">
                        <button onClick={() => compAction.mutate({ type: 'toggle', id: c.id, is_active: !c.is_active })}
                          className={`rounded-full px-3 py-1 text-xs font-medium ${c.is_active ? 'bg-berry-tint text-berry' : 'bg-powder text-warmgray'}`}>
                          {c.is_active ? 'активна' : 'скрыта'}
                        </button>
                      </td>
                    </tr>
                    );
                  })}
                  {visible.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-sm text-warmgray">Под фильтр не попало ни одной позиции.</td></tr>}
                </tbody>
              </table>
              );
            })()}
          </div>

          {/* Управление связями компонента с производственными картами */}
          {linksComp && (
            <div className="card mt-4 p-4" aria-label={`Карты позиции ${linksComp.name}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="font-display text-base font-semibold text-graphite">
                  Производственные карты: «{linksComp.name}» <span className="text-xs font-normal text-warmgray">({KIND_RU[linksComp.kind] ?? linksComp.kind})</span>
                </p>
                <button onClick={() => setLinksComp(null)} className="text-sm text-warmgray underline hover:no-underline">Закрыть</button>
              </div>
              {linksComp.kind !== 'filling' && (
                <p className="mt-2 text-sm text-warmgray">Связь с производственной картой применяется только к начинкам — прямой заказ подбирает карты именно по начинке.</p>
              )}
              {linksComp.kind === 'filling' && (
                <>
                  {links.isLoading && <p className="mt-3 flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}
                  {links.data?.ok && (
                    <>
                      <div className="mt-3">
                        <p className="text-xs font-medium text-warmgray uppercase">Связанные карты</p>
                        {links.data.data.links.length === 0 && <p className="mt-1 text-sm text-warmgray">Карты не привязаны — покупателю будет предложено согласование с кондитером.</p>}
                        <div className="mt-1.5 space-y-1.5">
                          {links.data.data.links.map((l) => (
                            <div key={l.recipe_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                              <div>
                                <p className="text-sm font-medium text-graphite">{l.title}</p>
                                <p className="text-xs text-warmgray">
                                  {l.conditer_name ?? 'автор не указан'} · выход партии: {l.output_g ? `${l.output_g} г` : 'не задан (базовая инструкция)'}
                                  {!(l.moderation_state === 'approved' && l.is_public) && ' · карта не готова к прямому заказу'}
                                </p>
                              </div>
                              <button aria-label={`Отвязать ${l.title}`}
                                onClick={() => compAction.mutate({ type: 'link', compId: linksComp.id, recipeId: l.recipe_id, remove: true })}
                                className="text-xs text-red-700 underline hover:no-underline">Отвязать</button>
                            </div>
                          ))}
                        </div>
                        <p className="mt-1.5 text-[11px] text-warmgray">Отвязка не затрагивает созданные заказы — их снимки спецификации сохраняются.</p>
                      </div>
                      <div className="mt-3">
                        <p className="text-xs font-medium text-warmgray uppercase">Найти карту по названию</p>
                        <input aria-label="Поиск производственной карты" placeholder="напр., Молочная девочка…" className="input-base mt-1 max-w-md"
                          value={cardQuery} onChange={(e) => setCardQuery(e.target.value)} />
                        {cardQuery.trim().length >= 2 && links.data.data.candidates.length === 0 && (
                          <p className="mt-1.5 text-sm text-warmgray">Ничего не найдено (готовые и уже привязанные карты исключены).</p>
                        )}
                        <div className="mt-2 space-y-1.5">
                          {links.data.data.candidates.map((cd) => (
                            <div key={cd.recipe_id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
                              <div>
                                <p className="text-sm font-medium text-graphite">{cd.title}</p>
                                <p className="text-xs text-warmgray">
                                  {cd.conditer_name ?? 'автор не указан'} · выход партии: {cd.output_g ? `${cd.output_g} г` : 'не задан (базовая инструкция)'}
                                  {cd.moderation_state !== 'approved' && ' · не одобрена модерацией'}
                                </p>
                              </div>
                              <button aria-label={`Привязать ${cd.title}`}
                                onClick={() => compAction.mutate({ type: 'link', compId: linksComp.id, recipeId: cd.recipe_id })}
                                disabled={cd.moderation_state !== 'approved'}
                                className="btn-primary !min-h-8 !px-3 text-xs disabled:opacity-40">Привязать</button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'moderation' && (
        <div className="mt-4 space-y-2">
          {moderation.data?.ok && moderation.data.data.pending.length === 0 && <p className="card p-6 text-center text-sm text-warmgray">Очередь модерации пуста.</p>}
          {moderation.data?.ok && moderation.data.data.pending.map((p) => (
            <div key={p.id} className="card flex flex-wrap items-center justify-between gap-2 p-3" aria-label={`Карточка ${p.title}`}>
              <div>
                <p className="text-sm font-semibold text-graphite">{p.title}</p>
                <p className="text-xs text-warmgray">{p.conditer_name} · {money(p.price_minor)} · {new Date(p.created_at).toLocaleDateString('ru-RU')}</p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => moderationAction.mutate({ product_id: p.id, action: 'approve' })} className="btn-primary !min-h-9 !px-4">Одобрить</button>
                <button onClick={() => moderationAction.mutate({ product_id: p.id, action: 'hide' })} className="btn-secondary !min-h-9 !px-4">Скрыть</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'disputes' && (
        <div className="mt-4">
          {disputes.isLoading && <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}
          {disputes.data?.ok && disputes.data.data.disputes.length === 0 && <p className="text-sm text-warmgray">Открытых споров нет.</p>}
          <div className="space-y-3">
            {disputes.data?.ok && disputes.data.data.disputes.map((d) => (
              <div key={d.id} className="card p-4" aria-label={`Спор по заказу ${d.order_number}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-graphite">Заказ {d.order_number} · {money(d.total_minor)} · статус {d.order_status}</p>
                  <span className="rounded-full bg-red-100 px-3 py-1 text-xs font-medium text-red-800">открыт</span>
                </div>
                <p className="mt-1 text-sm text-stone-600">{d.opened_by_name}: {d.reason}</p>
                <p className="text-xs text-warmgray">Покупатель {d.client_name} · Исполнитель {d.conditer_name}</p>
                <DisputeResolveForm disputeId={d.id} onResolve={(action, resolution) => disputeAction.mutate({ id: d.id, action, resolution })} busy={disputeAction.isPending} />
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'health' && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-graphite-soft">Полный центр — технические проверки, согласованность UI/API/БД, сценарии, безопасность, очередь исправлений и ИИ-адаптеры.</p>
          <a href="/admin/health" className="inline-flex items-center gap-2 rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep touch-target">Открыть Центр качества и развития</a>
        </div>
      )}

      {tab === 'audit' && (
        <div className="mt-4 overflow-x-auto">
          {audit.isLoading && <p className="flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}
          {audit.data?.ok && (
            <table className="w-full min-w-160 text-sm" aria-label="Журнал аудита">
              <thead>
                <tr className="text-left text-xs text-warmgray uppercase"><th className="p-2">Время</th><th className="p-2">Актор</th><th className="p-2">Действие</th><th className="p-2">Объект</th></tr>
              </thead>
              <tbody>
                {audit.data.data.audit.map((a) => (
                  <tr key={a.id} className="border-t border-line">
                    <td className="p-2 text-warmgray whitespace-nowrap">{new Date(a.created_at).toLocaleString('ru-RU')}</td>
                    <td className="p-2 text-graphite">{a.actor ?? '—'}</td>
                    <td className="p-2 font-medium text-graphite-soft">{a.action}</td>
                    <td className="p-2 text-warmgray">{a.target_type ?? ''}{a.target_id ? ` · ${a.target_id.slice(0, 8)}…` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

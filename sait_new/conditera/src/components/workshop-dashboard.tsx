'use client';

// §5: рабочее пространство мастерской — общий список заказов организации с фильтрами,
// назначение/смена ответственного, история действий с сотрудником, управление участниками.
// Действия по заказу (принять/оплата/производство) выполняются в кабинете; здесь —
// организационное управление. Полномочия проверяются сервером, UI лишь скрывает недоступное.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost, apiPatch } from '@/lib/api-client';
import { ProductionSpecPanel } from '@/components/production-spec';
import { toast } from 'sonner';
import { Building2, Loader2, UserPlus, Users, ClipboardList } from 'lucide-react';

type Org = {
  id: string; display_name: string; is_owner: boolean; members_count: number;
  my_status?: string | null; my_role?: string | null;
};
type Member = {
  id: string; user_id: string; status: string; role: string; created_at: string;
  display_name: string; email: string | null;
};
type OrgOrder = {
  id: string; order_number?: string; status: string; total_minor: number; counterparty: string;
  created_at: string; org_id: string | null; org_name?: string | null;
  has_production_spec?: boolean;
  assigned_user_id?: string | null; assigned_name?: string | null;
};
type HistoryRow = { from_status: string | null; to_status: string; note: string | null; created_at: string; actor_id: string | null; actor_name: string };

const STATUS_RU: Record<string, string> = {
  requested: 'Заявка отправлена', negotiating: 'Согласование', confirmed: 'Подтверждён',
  new: 'Новый', awaiting_payment: 'Ожидает оплаты', payment_reported: 'Заявлен перевод',
  payment_confirmed: 'Оплата подтверждена', in_progress: 'В производстве', ready: 'Готов',
  delivering: 'Доставка', completed: 'Завершён', cancelled: 'Отменён', disputed: 'Спор', rejected: 'Отклонён',
};
const ROLE_RU: Record<string, string> = {
  owner: 'Владелец', admin: 'Администратор', manager: 'Менеджер', executor: 'Исполнитель', observer: 'Наблюдатель',
};
const ROLES_SELECT = ['admin', 'manager', 'executor', 'observer'];
// Роли, которым разрешены операционные действия по заказу (сервер проверяет сам)
const ACT_ROLES = new Set(['owner', 'admin', 'manager', 'executor']);

export function WorkshopDashboard() {
  const qc = useQueryClient();
  const [selectedOrg, setSelectedOrg] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('all');
  const [assigneeFilter, setAssigneeFilter] = useState('all');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('observer');
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  const [openSpecId, setOpenSpecId] = useState<string | null>(null);

  // queryFn разворачивает ApiResult: data уже распакована, ошибки — через исключение
  // Отдельный ключ: OrganizationPanel кладёт в ['orgs'] сырой ApiResult — не смешивать
  const orgs = useQuery({
    queryKey: ['orgs-workshop'],
    queryFn: async () => {
      const r = await apiGet<{ organizations: Org[] }>('/api/organizations');
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
  });
  const orders = useQuery({
    queryKey: ['org-orders'],
    queryFn: async () => {
      const r = await apiGet<{ orders: OrgOrder[] }>('/api/orders');
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
  });
  const members = useQuery({
    queryKey: ['org-members', selectedOrg],
    queryFn: async () => {
      const r = await apiGet<{ members: Member[]; my_role: string }>(`/api/organizations/${selectedOrg}/members`);
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    enabled: Boolean(selectedOrg),
  });
  const history = useQuery({
    queryKey: ['order-history', openHistory],
    queryFn: async () => {
      const r = await apiGet<{ history: HistoryRow[] }>(`/api/orders/${openHistory}/history`);
      if (!r.ok) throw new Error(r.error.message);
      return r.data;
    },
    enabled: Boolean(openHistory),
  });

  const acceptInvite = useMutation({
    mutationFn: (orgId: string) => apiPost<{ message: string }>('/api/organizations/accept', { organization_id: orgId }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['orgs-workshop'] }); } else toast.error(res.error.message); },
  });
  const invite = useMutation({
    mutationFn: (p: { orgId: string; email: string; role: string }) => {
      // CSRF-токен читается в момент запроса (cookie может ротироваться после логина)
      const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
      return fetch('/api/organizations', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, credentials: 'same-origin', body: JSON.stringify({ organization_id: p.orgId, email: p.email, role: p.role }) }).then((r) => r.json());
    },
    onSuccess: (res: { ok?: boolean; data?: { message: string }; error?: { message: string } }) => {
      if (res.ok) { toast.success(res.data!.message); setInviteEmail(''); qc.invalidateQueries({ queryKey: ['org-members'] }); qc.invalidateQueries({ queryKey: ['orgs-workshop'] }); }
      else toast.error(res.error?.message ?? 'Ошибка приглашения');
    },
  });
  const setRole = useMutation({
    mutationFn: (p: { orgId: string; userId: string; role: string }) => apiPatch<{ message: string }>('/api/organizations', { organization_id: p.orgId, user_id: p.userId, role: p.role }),
    onSuccess: (res) => { if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['org-members'] }); } else toast.error(res.error.message); },
  });
  const revokeMut = useMutation({
    mutationFn: async (p: { orgId: string; userId: string }) => {
      const csrf = decodeURIComponent(document.cookie.split('; ').find((c) => c.startsWith('conditera-csrf='))?.split('=')[1] ?? '');
      const res = await fetch('/api/organizations', {
        method: 'DELETE', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, credentials: 'same-origin',
        body: JSON.stringify({ organization_id: p.orgId, user_id: p.userId }),
      });
      return (await res.json()) as { ok?: boolean; data?: { message: string }; error?: { message: string } };
    },
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data!.message); qc.invalidateQueries({ queryKey: ['org-members'] }); }
      else toast.error(res.error?.message ?? 'Ошибка отзыва доступа');
    },
  });
  const assign = useMutation({
    mutationFn: (p: { orderId: string; userId: string }) => apiPost<{ message: string }>(`/api/orders/${p.orderId}/assign`, { user_id: p.userId }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); qc.invalidateQueries({ queryKey: ['org-orders'] }); qc.invalidateQueries({ queryKey: ['order-history'] }); }
      else toast.error(res.error.message);
    },
  });

  if (orgs.isLoading) return <p className="flex items-center gap-2 text-sm text-stone-600"><Loader2 size={14} className="animate-spin" aria-hidden /> Загрузка организаций…</p>;

  const orgList = orgs.data?.organizations ?? [];
  const invitations = orgList.filter((o) => o.my_status === 'invited');
  const myOrgs = orgList.filter((o) => o.my_status === 'active' || o.is_owner);
  const org = myOrgs.find((o) => o.id === selectedOrg) ?? myOrgs[0] ?? null;
  const orgOrders = (orders.data?.orders ?? [])
    .filter((o) => o.org_id === org?.id)
    .filter((o) => statusFilter === 'all' || o.status === statusFilter)
    .filter((o) => assigneeFilter === 'all' || (assigneeFilter === 'none' ? !o.assigned_user_id : o.assigned_user_id === assigneeFilter));
  const memberList = members.data?.members ?? [];
  const myRole = members.data?.my_role ?? org?.my_role ?? null;
  const canManage = myRole === 'owner' || myRole === 'admin';
  const canAssign = myRole === 'owner' || myRole === 'admin' || myRole === 'manager';
  const assignable = memberList.filter((m) => m.status === 'active' && ACT_ROLES.has(m.role));

  return (
    <div className="space-y-6">
      {/* Приглашения, ожидающие принятия (§2: членство активирует приглашённый) */}
      {invitations.length > 0 && (
        <section className="rounded-xl border border-berry bg-berry-tint p-4" aria-label="Приглашения">
          <h3 className="text-sm font-semibold text-berry-deep">Приглашения в организации</h3>
          {invitations.map((o) => (
            <div key={o.id} className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm text-graphite"><Building2 size={14} className="mr-1 inline" aria-hidden />{o.display_name} — роль «{ROLE_RU[o.my_role ?? 'observer']}»</span>
              <button onClick={() => acceptInvite.mutate(o.id)} disabled={acceptInvite.isPending} className="rounded-lg bg-berry px-3 py-1.5 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
                Принять приглашение
              </button>
            </div>
          ))}
        </section>
      )}

      {myOrgs.length === 0 ? (
        <p className="text-sm text-graphite-soft">Организаций пока нет. Создайте мастерскую во вкладке «Организации».</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Мои организации">
            {myOrgs.map((o) => (
              <button
                key={o.id}
                role="tab"
                aria-selected={org?.id === o.id}
                onClick={() => setSelectedOrg(o.id)}
                className={`rounded-lg border px-3 py-1.5 text-sm touch-target ${org?.id === o.id ? 'border-berry bg-berry-tint font-medium text-berry-deep' : 'border-line bg-white text-graphite hover:bg-milk-deep'}`}
              >
                <Building2 size={14} className="mr-1 inline" aria-hidden />{o.display_name}
              </button>
            ))}
          </div>

          {org && (
            <>
              {/* Заказы организации: фильтры по состоянию и ответственному (§5) */}
              <section className="rounded-xl border border-line bg-white p-4" aria-label="Заказы мастерской">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-graphite"><ClipboardList size={15} aria-hidden /> Заказы мастерской</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  <label className="text-xs text-stone-600">Статус
                    <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="ml-1 rounded-lg border border-line bg-white p-1.5 text-sm">
                      <option value="all">Все</option>
                      {Object.entries(STATUS_RU).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-stone-600">Ответственный
                    <select value={assigneeFilter} onChange={(e) => setAssigneeFilter(e.target.value)} className="ml-1 rounded-lg border border-line bg-white p-1.5 text-sm">
                      <option value="all">Все</option>
                      <option value="none">Не назначен</option>
                      {assignable.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
                    </select>
                  </label>
                </div>
                {orgOrders.length === 0 ? (
                  <p className="mt-3 text-sm text-graphite-soft">Заказов по выбранным фильтрам нет.</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {orgOrders.map((o) => (
                      <li key={o.id} className="rounded-lg border border-line bg-milk p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm text-graphite">
                            <span className="font-medium">{STATUS_RU[o.status] ?? o.status}</span> · {o.counterparty} · {(o.total_minor / 100).toLocaleString('ru-RU')} ₽
                            {o.assigned_name && <span className="ml-2 rounded bg-white px-1.5 py-0.5 text-xs text-stone-600">Ответственный: {o.assigned_name}</span>}
                          </div>
                          {canAssign && (
                            <label className="text-xs text-stone-600">Ответственный
                              <select
                                value={o.assigned_user_id ?? ''}
                                onChange={(e) => assign.mutate({ orderId: o.id, userId: e.target.value })}
                                disabled={assign.isPending}
                                className="ml-1 rounded-lg border border-line bg-white p-1.5 text-sm"
                                aria-label={`Назначить ответственного по заказу ${o.id.slice(0, 8)}`}
                              >
                                <option value="">Не назначен</option>
                                {assignable.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name}</option>)}
                              </select>
                            </label>
                          )}
                        </div>
                        <button
                          onClick={() => setOpenHistory(openHistory === o.id ? null : o.id)}
                          className="mt-2 text-xs font-medium text-berry-deep underline-offset-2 hover:underline touch-target"
                          aria-expanded={openHistory === o.id}
                        >
                          {openHistory === o.id ? 'Скрыть историю' : 'История действий'}
                        </button>
                        {o.has_production_spec && (
                          <button
                            onClick={() => setOpenSpecId(openSpecId === o.id ? null : o.id)}
                            className="ml-3 inline-flex items-center gap-1 rounded-full bg-berry-tint px-2.5 py-1 text-xs font-semibold text-berry hover:bg-berry hover:text-white touch-target"
                            aria-expanded={openSpecId === o.id}
                          >
                            <ClipboardList size={12} className="inline" aria-hidden />
                            {openSpecId === o.id ? 'Скрыть спецификацию' : 'Спецификация и этапы'}
                          </button>
                        )}
                        {openSpecId === o.id && <ProductionSpecPanel orderId={o.id} />}
                        {openHistory === o.id && (
                          <div className="mt-2 rounded-lg border border-line bg-white p-2" aria-label="История действий заказа">
                            {history.isLoading ? <p className="text-xs text-stone-600">Загрузка…</p> : (
                              <ol className="space-y-1">
                                {(history.data?.history ?? []).map((h, i) => (
                                  <li key={i} className="text-xs text-graphite-soft">
                                    {new Date(h.created_at).toLocaleString('ru-RU')} · <span className="font-medium text-graphite">{h.actor_name}</span> · {h.from_status && h.from_status !== h.to_status ? `${STATUS_RU[h.from_status] ?? h.from_status} → ${STATUS_RU[h.to_status] ?? h.to_status}` : STATUS_RU[h.to_status] ?? h.to_status}
                                    {h.note ? ` · ${h.note}` : ''}
                                  </li>
                                ))}
                                {(history.data?.history ?? []).length === 0 && <li className="text-xs text-stone-600">Событий пока нет</li>}
                              </ol>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Участники и приглашения (§2/§5) */}
              <section className="rounded-xl border border-line bg-white p-4" aria-label="Участники организации">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-graphite"><Users size={15} aria-hidden /> Участники · ваша роль: {ROLE_RU[myRole ?? 'observer']}</h3>
                <ul className="mt-2 space-y-2">
                  {memberList.map((m) => (
                    <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-milk p-2.5">
                      <div className="text-sm text-graphite">
                        {m.display_name}
                        {m.email && <span className="ml-1 text-xs text-stone-500">({m.email})</span>}
                        <span className={`ml-2 rounded px-1.5 py-0.5 text-xs ${m.status === 'invited' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>
                          {m.status === 'invited' ? 'Приглашён — не принял' : ROLE_RU[m.role] ?? m.role}
                        </span>
                      </div>
                      {canManage && m.status !== 'invited' && (
                        <div className="flex items-center gap-1">
                          <label className="text-xs text-stone-600">Роль
                            <select
                              value={m.role}
                              onChange={(e) => setRole.mutate({ orgId: org.id, userId: m.user_id, role: e.target.value })}
                              disabled={setRole.isPending}
                              className="ml-1 rounded-lg border border-line bg-white p-1.5 text-sm"
                              aria-label={`Роль участника ${m.display_name}`}
                            >
                              {ROLES_SELECT.map((r) => <option key={r} value={r}>{ROLE_RU[r]}</option>)}
                            </select>
                          </label>
                          <button
                            onClick={() => revokeMut.mutate({ orgId: org.id, userId: m.user_id })}
                            disabled={revokeMut.isPending}
                            className="rounded-lg border border-stone-400 px-2 py-1.5 text-xs text-stone-600 hover:bg-stone-50 disabled:opacity-50 touch-target"
                          >
                            Отозвать доступ
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {canManage && (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <label className="text-xs text-stone-600" htmlFor="ws-invite-email">Email сотрудника
                      <input id="ws-invite-email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="сотрудник@example.ru" className="mt-0.5 block w-56 rounded-lg border border-line bg-white p-2 text-sm" />
                    </label>
                    <label className="text-xs text-stone-600">Роль
                      <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)} aria-label="Роль приглашения" className="ml-1 rounded-lg border border-line bg-white p-2 text-sm">
                        {ROLES_SELECT.map((r) => <option key={r} value={r}>{ROLE_RU[r]}</option>)}
                      </select>
                    </label>
                    <button
                      onClick={() => invite.mutate({ orgId: org.id, email: inviteEmail.trim(), role: inviteRole })}
                      disabled={!inviteEmail.trim() || invite.isPending}
                      className="rounded-lg bg-berry px-3 py-2 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target"
                    >
                      <UserPlus size={14} className="mr-1 inline" aria-hidden /> Пригласить
                    </button>
                  </div>
                )}
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

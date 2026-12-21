'use client';

// Организация: создание, список моих организаций, приглашение сотрудника по email платформы.
// Владелец приглашает; повторное приглашение — безопасно (on conflict → active).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { apiGet, apiPost } from '@/lib/api-client';
import { toast } from 'sonner';
import { Building2, Loader2, UserPlus } from 'lucide-react';

type Org = {
  id: string; org_type: string; legal_name: string; display_name: string;
  verification_status: string; is_owner: boolean; members_count: number; products_count: number;
};

const ORG_TYPE_RU: Record<string, string> = {
  individual_business: 'ИП', company: 'Компания', studio: 'Студия', supplier: 'Поставщик',
  service_provider: 'Услуга', venue: 'Площадка', courier_company: 'Доставка', franchise: 'Франшиза',
};

export function OrganizationPanel() {
  const qc = useQueryClient();
  const [displayName, setDisplayName] = useState('');
  const [orgType, setOrgType] = useState('studio');
  const [inviteOrg, setInviteOrg] = useState<Record<string, string>>({});

  const orgs = useQuery({ queryKey: ['orgs'], queryFn: () => apiGet<{ organizations: Org[] }>('/api/organizations') });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['orgs'] });

  const createOrg = useMutation({
    mutationFn: () => apiPost<{ message: string }>('/api/organizations', { display_name: displayName, org_type: orgType }),
    onSuccess: (res) => {
      if (res.ok) { toast.success(res.data.message); setDisplayName(''); invalidate(); }
      else toast.error(res.error.message);
    },
  });
  const inviteMut = useMutation({
    mutationFn: (p: { orgId: string; email: string }) => apiFetchPut<{ message: string }>(p) as Promise<PutResult<{ message: string }>>,
    onSuccess: (res: PutResult<{ message: string }>) => {
      if (res.ok && res.data) { toast.success(res.data.message); invalidate(); }
      else toast.error(res.error?.message ?? 'Ошибка');
    },
  });

  return (
    <section aria-label="Организации" className="card p-4">
      <h2 className="flex items-center gap-2 font-display text-lg font-semibold text-graphite">
        <Building2 size={18} className="text-berry" aria-hidden /> Организация
      </h2>
      <p className="mt-1 text-sm text-warmgray">
        Кондитерская, студия или поставщик: управление сотрудниками и реквизитами. Проверку организации проводит администратор.
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Название организации"
          className="input-base flex-1"
          aria-label="Название организации"
        />
        <select value={orgType} onChange={(e) => setOrgType(e.target.value)} className="input-base sm:w-48" aria-label="Тип организации">
          <option value="studio">Студия</option>
          <option value="individual_business">ИП</option>
          <option value="company">Компания</option>
          <option value="supplier">Поставщик</option>
          <option value="service_provider">Сервис-провайдер</option>
          <option value="courier_company">Служба доставки</option>
        </select>
        <button
          onClick={() => createOrg.mutate()}
          disabled={displayName.trim().length < 3 || createOrg.isPending}
          className="rounded-lg bg-berry px-4 py-2 text-sm font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target"
        >
          Создать
        </button>
      </div>

      {orgs.isLoading && <p className="mt-3 flex items-center gap-2 text-sm text-warmgray"><Loader2 className="h-4 w-4 animate-spin" /> Загрузка…</p>}

      <div className="mt-4 space-y-3">
        {orgs.data?.ok && orgs.data.data.organizations.map((o) => (
          <div key={o.id} className="rounded-xl border border-line bg-milk p-3" aria-label={`Организация ${o.display_name}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium text-graphite">{o.display_name}</p>
                <p className="text-xs text-warmgray">
                  {ORG_TYPE_RU[o.org_type] ?? o.org_type}
                  {' · '}{o.members_count} сотрудн.{' · '}{o.products_count} изделий
                  {o.is_owner ? ' · вы владелец' : ' · вы сотрудник'}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-medium ${o.verification_status === 'verified' ? 'bg-emerald-100 text-emerald-800' : 'bg-stone-200 text-stone-600'}`}>
                {o.verification_status === 'verified' ? 'проверена' : o.verification_status === 'unverified' ? 'не проверена' : o.verification_status}
              </span>
            </div>
            {o.is_owner && (
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  value={inviteOrg[o.id] ?? ''}
                  onChange={(e) => setInviteOrg((m) => ({ ...m, [o.id]: e.target.value }))}
                  placeholder="Email сотрудника (зарегистрирован на платформе)"
                  className="input-base flex-1"
                  aria-label={`Email сотрудника для ${o.display_name}`}
                />
                <button
                  onClick={() => inviteMut.mutate({ orgId: o.id, email: (inviteOrg[o.id] ?? '').trim() })}
                  disabled={!(inviteOrg[o.id] ?? '').includes('@') || inviteMut.isPending}
                  className="rounded-lg border border-berry px-3 py-2 text-sm font-medium text-berry-deep hover:bg-berry-tint disabled:opacity-50 touch-target"
                >
                  <UserPlus size={14} className="inline" aria-hidden /> Пригласить
                </button>
              </div>
            )}
          </div>
        ))}
        {orgs.data?.ok && orgs.data.data.organizations.length === 0 && (
          <p className="text-sm text-warmgray">Организаций пока нет.</p>
        )}
      </div>
    </section>
  );
}

// PUT для приглашения (api-client пока без put-хелпера): прямой fetch с csrf-клиентом
import { getCsrfToken } from '@/lib/api-client';
async function apiFetchPut<T>(p: { orgId: string; email: string }): Promise<{ ok: boolean; data?: T; error?: { message: string } }> {
  const res = await fetch('/api/organizations', {
    method: 'PUT',
    headers: { 'content-type': 'application/json', 'x-csrf-token': getCsrfToken() },
    credentials: 'same-origin',
    body: JSON.stringify({ organization_id: p.orgId, email: p.email }),
  });
  const json = (await res.json()) as { ok?: boolean; data?: T; error?: { message: string } };
  if (json?.ok) return { ok: true, data: json.data as T };
  return { ok: false, error: json?.error ?? { message: 'Ошибка' } };
}

type PutResult<T> = { ok: boolean; data?: T; error?: { message: string } };

'use client';

// Полноценный профиль пользователя: аватар, личные данные, контакты и адрес,
// уведомления, безопасность (смена пароля), рабочие контексты ролей.
// Данные сохраняются PATCH /api/profile; аватар — POST /api/profile/avatar (multipart).
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Camera, Trash2 } from 'lucide-react';
import { apiFetch, apiPatch, apiPost, apiUpload } from '@/lib/api-client';

const ROLE_TITLES: Record<string, string> = {
  client: 'Покупатель', conditer: 'Кондитер', studio: 'Студия', admin: 'Администратор', moderator: 'Модератор',
  support: 'Поддержка', partner: 'Партнёр лояльности', super_admin: 'Владелец платформы', courier: 'Курьер',
};

export type ProfileData = {
  display_name: string;
  email: string;
  avatar_url: string | null;
  bio: string | null;
  birth_date: string | null;
  city: string | null;
  phone: string | null;
  default_address: { city?: string; street?: string; note?: string } | null;
  preferred_contact: string;
  email_notifications: boolean;
  telegram_notifications: boolean;
  active_role_context: string;
};

const CONTACT_OPTIONS = [
  { id: 'app', label: 'Уведомления на сайте' },
  { id: 'email', label: 'Электронная почта' },
  { id: 'phone', label: 'Телефон / SMS' },
  { id: 'telegram', label: 'Telegram' },
];

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
}

const inputCls = 'mt-1 w-full rounded-lg border border-line bg-white p-3 text-sm';
const labelCls = 'text-sm font-medium text-graphite-700';

export function ProfileView({ profile, ownedRoles, allRoleSlugs, createdAt }: {
  profile: ProfileData;
  ownedRoles: string[];
  allRoleSlugs: { slug: string; title: string }[];
  createdAt: string;
}) {
  const router = useRouter();
  const [p, setP] = useState(profile);
  const [busy, setBusy] = useState(false);
  const [personal, setPersonal] = useState({
    display_name: profile.display_name,
    bio: profile.bio ?? '',
    birth_date: profile.birth_date ?? '',
  });
  const [contacts, setContacts] = useState({
    phone: profile.phone ?? '',
    city: profile.city ?? '',
    street: profile.default_address?.street ?? '',
    addressNote: profile.default_address?.note ?? '',
    preferred_contact: profile.preferred_contact,
  });
  const [pw, setPw] = useState({ current: '', next: '', repeat: '' });
  const fileRef = useRef<HTMLInputElement>(null);

  async function patch(body: Record<string, unknown>, successMsg?: string) {
    setBusy(true);
    const res = await apiPatch<{ profile: ProfileData; message: string }>('/api/profile', body);
    setBusy(false);
    if (res.ok) {
      setP((prev) => ({ ...prev, ...res.data.profile }));
      if (successMsg) toast.success(successMsg);
      router.refresh();
      return true;
    }
    toast.error(res.error.message);
    return false;
  }

  async function uploadAvatar(file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return toast.error('Поддерживаются PNG, JPEG или WebP');
    if (file.size > 2 * 1024 * 1024) return toast.error('Файл больше 2 МБ');
    const form = new FormData();
    form.append('file', file);
    setBusy(true);
    const res = await apiUpload<{ avatar_url: string; message: string }>('/api/profile/avatar', form);
    setBusy(false);
    if (res.ok) {
      setP((prev) => ({ ...prev, avatar_url: res.data.avatar_url }));
      toast.success(res.data.message);
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function deleteAvatar() {
    setBusy(true);
    const res = await apiFetch<{ message: string }>('/api/profile/avatar', { method: 'DELETE' });
    setBusy(false);
    if (res.ok) {
      setP((prev) => ({ ...prev, avatar_url: null }));
      toast.success('Аватар удалён');
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.next !== pw.repeat) return toast.error('Новые пароли не совпадают');
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/profile/password', { current_password: pw.current, new_password: pw.next });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setPw({ current: '', next: '', repeat: '' });
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <div className="space-y-5">
      {/* Шапка профиля */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          <div className="relative">
            <div className="h-24 w-24 overflow-hidden rounded-2xl border border-line bg-powder-soft">
              {p.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.avatar_url} alt="Аватар" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center font-display text-2xl font-semibold text-berry">{initials(p.display_name)}</div>
              )}
            </div>
            <button
              type="button"
              aria-label="Загрузить аватар"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
              className="absolute -bottom-2 -right-2 rounded-full bg-berry p-2 text-white shadow hover:bg-berry-deep touch-target disabled:opacity-50"
            >
              <Camera className="h-4 w-4" />
            </button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadAvatar(f); e.target.value = ''; }} />
          </div>
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <h1 className="truncate text-2xl font-bold text-graphite">{p.display_name}</h1>
            <p className="mt-0.5 text-sm text-graphite-soft">{p.email} · в платформе с {new Date(createdAt).toLocaleDateString('ru-RU')}</p>
            <div className="mt-2 flex flex-wrap justify-center gap-1.5 sm:justify-start">
              {ownedRoles.map((r) => (
                <span key={r} className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${r === p.active_role_context ? 'bg-berry text-white' : 'bg-powder-soft text-graphite-soft'}`}>
                  {ROLE_TITLES[r] ?? r}
                </span>
              ))}
            </div>
          </div>
          {p.avatar_url && (
            <button type="button" onClick={deleteAvatar} disabled={busy} className="rounded-lg border border-line p-2 text-warmgray hover:text-berry touch-target disabled:opacity-50" aria-label="Удалить аватар">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </section>

      {/* Личные данные */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <h2 className="text-lg font-semibold text-graphite">Личные данные</h2>
        <form
          onSubmit={(e) => { e.preventDefault(); patch({ display_name: personal.display_name, bio: personal.bio, birth_date: personal.birth_date || null }, 'Личные данные сохранены'); }}
          className="mt-4 space-y-4"
        >
          <div>
            <label htmlFor="pf-name" className={labelCls}>Отображаемое имя</label>
            <input id="pf-name" required value={personal.display_name} onChange={(e) => setPersonal({ ...personal, display_name: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pf-birth" className={labelCls}>Дата рождения</label>
            <input id="pf-birth" type="date" value={personal.birth_date} onChange={(e) => setPersonal({ ...personal, birth_date: e.target.value })} className={inputCls} />
          </div>
          <div>
            <label htmlFor="pf-bio" className={labelCls}>О себе</label>
            <textarea id="pf-bio" rows={3} maxLength={1000} value={personal.bio} onChange={(e) => setPersonal({ ...personal, bio: e.target.value })} className={inputCls} placeholder="Пара слов о себе — видят кондитеры при заказе" />
          </div>
          <button type="submit" disabled={busy} className="rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </form>
      </section>

      {/* Контакты и адрес */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <h2 className="text-lg font-semibold text-graphite">Контакты и адрес доставки</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            patch({
              phone: contacts.phone,
              city: contacts.city,
              preferred_contact: contacts.preferred_contact,
              default_address: { city: contacts.city, street: contacts.street, note: contacts.addressNote },
            }, 'Контакты сохранены');
          }}
          className="mt-4 space-y-4"
        >
          <div className="grid gap-4 sm:grid-cols-2 grid-cols-1">
            <div>
              <label htmlFor="pf-phone" className={labelCls}>Телефон</label>
              <input id="pf-phone" type="tel" value={contacts.phone} onChange={(e) => setContacts({ ...contacts, phone: e.target.value })} className={inputCls} placeholder="+7 900 000-00-00" />
            </div>
            <div>
              <label htmlFor="pf-city" className={labelCls}>Город</label>
              <input id="pf-city" value={contacts.city} onChange={(e) => setContacts({ ...contacts, city: e.target.value })} className={inputCls} />
            </div>
          </div>
          <div>
            <label htmlFor="pf-street" className={labelCls}>Адрес доставки по умолчанию</label>
            <input id="pf-street" value={contacts.street} onChange={(e) => setContacts({ ...contacts, street: e.target.value })} className={inputCls} placeholder="Улица, дом, квартира" />
          </div>
          <div>
            <label htmlFor="pf-addr-note" className={labelCls}>Комментарий курьеру</label>
            <input id="pf-addr-note" value={contacts.addressNote} onChange={(e) => setContacts({ ...contacts, addressNote: e.target.value })} className={inputCls} placeholder="Код домофона, этаж…" />
          </div>
          <div>
            <label htmlFor="pf-contact" className={labelCls}>Предпочтительный способ связи</label>
            <select id="pf-contact" value={contacts.preferred_contact} onChange={(e) => setContacts({ ...contacts, preferred_contact: e.target.value })} className={inputCls}>
              {CONTACT_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <button type="submit" disabled={busy} className="rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Сохраняем…' : 'Сохранить'}
          </button>
        </form>
      </section>

      {/* Уведомления */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <h2 className="text-lg font-semibold text-graphite">Уведомления</h2>
        <div className="mt-3 space-y-3">
          {([
            { key: 'email_notifications', label: 'Email-уведомления', hint: 'Статусы заказов, подтверждения, рассылка платформы' },
            { key: 'telegram_notifications', label: 'Telegram-уведомления', hint: 'Личные сообщения бота о заказах (нужна привязка аккаунта)' },
          ] as const).map((row) => (
            <label key={row.key} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3 hover:bg-powder-soft">
              <input
                type="checkbox"
                checked={p[row.key]}
                disabled={busy}
                onChange={(e) => patch({ [row.key]: e.target.checked })}
                className="mt-0.5 h-4 w-4 accent-berry"
              />
              <span>
                <span className="block text-sm font-medium text-graphite">{row.label}</span>
                <span className="mt-0.5 block text-xs text-warmgray">{row.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {/* Безопасность */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <h2 className="text-lg font-semibold text-graphite">Безопасность</h2>
        <form onSubmit={changePassword} className="mt-4 space-y-4">
          <div>
            <label htmlFor="pf-pw-cur" className={labelCls}>Текущий пароль</label>
            <input id="pf-pw-cur" type="password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} className={inputCls} autoComplete="current-password" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 grid-cols-1">
            <div>
              <label htmlFor="pf-pw-new" className={labelCls}>Новый пароль (мин. 8 символов)</label>
              <input id="pf-pw-new" type="password" required minLength={8} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} className={inputCls} autoComplete="new-password" />
            </div>
            <div>
              <label htmlFor="pf-pw-rep" className={labelCls}>Повторите новый пароль</label>
              <input id="pf-pw-rep" type="password" required minLength={8} value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} className={inputCls} autoComplete="new-password" />
            </div>
          </div>
          <button type="submit" disabled={busy} className="rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Меняем…' : 'Сменить пароль'}
          </button>
        </form>
      </section>

      {/* Рабочие контексты */}
      <section className="rounded-2xl border border-line bg-card p-6">
        <h2 className="text-lg font-semibold text-graphite">Рабочие контексты</h2>
        <p className="mt-1 text-sm text-graphite-soft">
          Один человек может иметь несколько ролей и переключать рабочий контекст. Полномочия всегда проверяются сервером;
          назначение новых ролей — только администратором платформы.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          {ownedRoles.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => patch({ active_role_context: r }, 'Контекст роли: ' + (ROLE_TITLES[r] ?? r))}
              disabled={busy}
              className={`rounded-lg px-4 py-2 text-sm touch-target ${p.active_role_context === r ? 'bg-berry text-white' : 'border border-line bg-white text-graphite-700 hover:bg-milk-deep'}`}
            >
              {ROLE_TITLES[r] ?? r}
            </button>
          ))}
        </div>
        <p className="mt-3 text-xs text-warmgray">
          Всего ролей на платформе: {allRoleSlugs.length}. Ваши: {ownedRoles.join(', ')}.
        </p>
      </section>
    </div>
  );
}

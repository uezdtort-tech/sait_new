'use client';

// Авторизация: единый блок вкладок (Вход / Регистрация / Восстановление) и модальное окно.
// Соцкнопки Яндекс/VK/Google ведут на /api/auth/oauth/{provider}/start — если провайдер
// настроен секретами, происходит редирект к нему; если нет — честное объяснение на /login.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api-client';

type TabId = 'login' | 'register' | 'recover';
type OAuthStatus = { providers: { provider: string; label: string; configured: boolean }[] };

const TABS: { id: TabId; label: string }[] = [
  { id: 'login', label: 'Вход' },
  { id: 'register', label: 'Регистрация' },
  { id: 'recover', label: 'Восстановление' },
];

const SOCIALS: { provider: string; label: string; className: string }[] = [
  { provider: 'yandex', label: 'Яндекс', className: 'bg-[#FC3F1D] text-white hover:bg-[#e3381a]' },
  { provider: 'vk', label: 'VK', className: 'bg-[#0077FF] text-white hover:bg-[#0066dd]' },
  { provider: 'google', label: 'Google', className: 'bg-white text-graphite border border-line hover:bg-powder-soft' },
];

export function AuthTabs({ onDone, initialTab = 'login' }: { onDone?: () => void; initialTab?: TabId }) {
  const router = useRouter();
  const pathname = usePathname();
  const [tab, setTab] = useState<TabId>(initialTab);
  const [busy, setBusy] = useState(false);
  const [oauth, setOauth] = useState<OAuthStatus['providers'] | null>(null);

  // login
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // register
  const [name, setName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regRole, setRegRole] = useState<'client' | 'conditer' | 'courier'>('client');
  // recover
  const [recoverEmail, setRecoverEmail] = useState('');
  const [devToken, setDevToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [recoverStage, setRecoverStage] = useState<'request' | 'reset' | 'sent'>('request');
  const [recoverMsg, setRecoverMsg] = useState('');

  useEffect(() => {
    let alive = true;
    apiGet<OAuthStatus>('/api/auth/oauth/status').then((res) => {
      if (alive && res.ok) setOauth(res.data.providers);
    }).catch(() => {});
    return () => { alive = false; };
  }, []);

  function finish(redirect: string) {
    onDone?.();
    router.push(redirect);
    router.refresh();
  }

  async function submitLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string; redirect: string }>('/api/auth/login', { email, password });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      finish(res.data.redirect || '/cabinet');
    } else {
      toast.error(res.error.message);
    }
  }

  async function submitRegister(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/auth/register', {
      email, password, display_name: name, phone: regPhone || undefined, role: regRole,
    });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      finish('/cabinet');
    } else {
      toast.error(res.error.message);
    }
  }

  async function submitRecover(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string; dev_token?: string; smtp_configured: boolean }>('/api/auth/recover', { email: recoverEmail });
    setBusy(false);
    if (!res.ok) return toast.error(res.error.message);
    if (res.data.dev_token) {
      // Dev-среда без SMTP: токен выдан, доставка честно не выполнялась — смена пароля прямо здесь.
      setDevToken(res.data.dev_token);
      setRecoverMsg(res.data.message);
      setRecoverStage('reset');
    } else {
      setRecoverMsg(res.data.message);
      setRecoverStage('sent');
    }
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await apiPost<{ message: string }>('/api/auth/reset', { token: devToken, password: newPassword });
    setBusy(false);
    if (res.ok) {
      toast.success(res.data.message);
      setTab('login');
      setRecoverStage('request');
      setDevToken('');
      setNewPassword('');
    } else {
      toast.error(res.error.message);
    }
  }

  function socialStart(provider: string) {
    // Полностраничный переход: API-маршрут отвечает 302 на страницу провайдера (или на
    // /login с честным объяснением) — router.push здесь не подходит для OAuth-цепочки.
    // Со страницы /login после входа ведём в кабинет, иначе получится петля.
    const target = pathname && pathname !== '/login' ? pathname : '/cabinet';
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(target)}`);
  }

  const inputCls = 'mt-1 w-full rounded-lg border border-line bg-white p-3 text-sm';
  const labelCls = 'text-sm font-medium text-graphite-700';

  return (
    <div>
      {/* Вкладки */}
      <div role="tablist" aria-label="Авторизация" className="flex gap-1 rounded-xl bg-powder-soft p-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => { setTab(t.id); setRecoverStage('request'); }}
            className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium transition touch-target ${
              tab === t.id ? 'bg-white text-berry shadow-sm' : 'text-graphite-soft hover:text-graphite'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Соцкнопки — доступны во всех вкладках */}
      <div className="mt-4">
        <p className="text-xs text-warmgray">Быстрый вход через провайдеров</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {SOCIALS.map((s) => {
            const st = oauth?.find((p) => p.provider === s.provider);
            return (
              <button
                key={s.provider}
                type="button"
                onClick={() => socialStart(s.provider)}
                title={st && !st.configured ? `${s.label}: провайдер не настроен в этой среде` : `Войти через ${s.label}`}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2.5 text-sm font-medium transition touch-target ${s.className}`}
              >
                {s.label}
                {oauth && !st?.configured && <span aria-hidden className="text-[10px] opacity-70">•</span>}
              </button>
            );
          })}
        </div>
        {oauth && oauth.some((p) => !p.configured) && (
          <p className="mt-1.5 text-[11px] leading-snug text-warmgray">
            Точка • — секреты провайдера не заданы в этой среде; нажатие честно объяснит состояние.
          </p>
        )}
      </div>

      <div className="my-4 flex items-center gap-3 text-[11px] text-warmgray" aria-hidden>
        <span className="h-px flex-1 bg-line" />или по почте<span className="h-px flex-1 bg-line" />
      </div>

      {tab === 'login' && (
        <form onSubmit={submitLogin} className="space-y-3">
          <div>
            <label htmlFor="auth-email" className={labelCls}>Электронная почта</label>
            <input id="auth-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="email" />
          </div>
          <div>
            <label htmlFor="auth-password" className={labelCls}>Пароль</label>
            <input id="auth-password" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="current-password" />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Вход…' : 'Войти'}
          </button>
          <p className="text-center text-xs text-graphite-soft">
            Кондитеры попадают в кабинет каталога, покупатели — в личный кабинет.
          </p>
        </form>
      )}

      {tab === 'register' && (
        <form onSubmit={submitRegister} className="space-y-3">
          <div>
            <label htmlFor="auth-name" className={labelCls}>Как вас зовут</label>
            <input id="auth-name" required value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="name" />
          </div>
          <div>
            <label htmlFor="auth-reg-phone" className={labelCls}>Телефон (для связи по заказам)</label>
            <input id="auth-reg-phone" type="tel" value={regPhone} onChange={(e) => setRegPhone(e.target.value)} className={inputCls} placeholder="+7 900 000-00-00" autoComplete="tel" />
          </div>
          <fieldset>
            <legend className={labelCls}>Кем вы на платформе</legend>
            <div className="mt-1 grid grid-cols-3 gap-2">
              {([
                { id: 'client', label: 'Покупатель', hint: 'Заказывать десерты' },
                { id: 'conditer', label: 'Кондитер', hint: 'Продавать изделия' },
                { id: 'courier', label: 'Курьер', hint: 'Доставлять заказы' },
              ] as const).map((r) => (
                <label
                  key={r.id}
                  className={`cursor-pointer rounded-xl border p-2.5 text-center text-xs transition ${
                    regRole === r.id ? 'border-berry bg-berry-tint text-berry' : 'border-line text-graphite-soft hover:bg-powder-soft'
                  }`}
                >
                  <input type="radio" name="reg-role" value={r.id} checked={regRole === r.id} onChange={() => setRegRole(r.id)} className="sr-only" />
                  <span className="block font-medium">{r.label}</span>
                  <span className="mt-0.5 block text-[10px] leading-tight text-warmgray">{r.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="auth-reg-email" className={labelCls}>Электронная почта</label>
            <input id="auth-reg-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="email" />
          </div>
          <div>
            <label htmlFor="auth-reg-password" className={labelCls}>Пароль (минимум 8 символов)</label>
            <input id="auth-reg-password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-emerald-600 px-6 py-3 font-medium text-white hover:bg-emerald-700 disabled:opacity-50 touch-target">
            {busy ? 'Создаём аккаунт…' : 'Зарегистрироваться'}
          </button>
          <p className="text-center text-xs text-graphite-soft">
            Один человек — один аккаунт. Кондитеру доступен кабинет каталога (карточки проходят модерацию), остальные роли назначает администратор.
          </p>
        </form>
      )}

      {tab === 'recover' && recoverStage === 'request' && (
        <form onSubmit={submitRecover} className="space-y-3">
          <p className="text-xs text-graphite-soft">Укажите почту — отправим одноразовую ссылку восстановления (или выдадим токен, если SMTP не настроен).</p>
          <div>
            <label htmlFor="auth-recover-email" className={labelCls}>Электронная почта</label>
            <input id="auth-recover-email" type="email" required value={recoverEmail} onChange={(e) => setRecoverEmail(e.target.value)} className={inputCls} autoComplete="email" />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-berry px-6 py-3 font-medium text-white hover:bg-berry-deep disabled:opacity-50 touch-target">
            {busy ? 'Отправляем…' : 'Восстановить пароль'}
          </button>
        </form>
      )}

      {tab === 'recover' && recoverStage === 'reset' && (
        <form onSubmit={submitReset} className="space-y-3">
          <p className="rounded-lg bg-berry-tint p-3 text-xs text-graphite-soft">{recoverMsg}</p>
          <div>
            <label htmlFor="auth-reset-token" className={labelCls}>Токен восстановления</label>
            <input id="auth-reset-token" required value={devToken} onChange={(e) => setDevToken(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label htmlFor="auth-new-password" className={labelCls}>Новый пароль (минимум 8 символов)</label>
            <input id="auth-new-password" type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputCls} autoComplete="new-password" />
          </div>
          <button type="submit" disabled={busy} className="w-full rounded-xl bg-emerald-600 px-6 py-3 font-medium text-white hover:bg-emerald-700 disabled:opacity-50 touch-target">
            {busy ? 'Меняем…' : 'Сменить пароль'}
          </button>
        </form>
      )}

      {tab === 'recover' && recoverStage === 'sent' && (
        <div className="space-y-3">
          <p className="rounded-lg bg-emerald-50 p-3 text-sm text-graphite-soft">{recoverMsg}</p>
          <p className="text-xs text-warmgray">
            Если письмо не пришло — откройте ссылку из письма или используйте страницу <Link href="/reset" className="text-berry hover:underline">ввода токена</Link>.
          </p>
          <button type="button" onClick={() => setRecoverStage('request')} className="w-full rounded-xl border border-line px-6 py-3 text-sm font-medium text-graphite hover:bg-powder-soft touch-target">
            Запросить снова
          </button>
        </div>
      )}
    </div>
  );
}

export function AuthModal({ open, onClose, initialTab }: { open: boolean; onClose: () => void; initialTab?: TabId }) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-graphite/40 p-4 backdrop-blur-sm sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Вход или регистрация"
        className="relative w-full max-w-md rounded-3xl border border-line bg-card p-6 shadow-xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button onClick={onClose} aria-label="Закрыть" className="absolute right-4 top-4 rounded-full p-2 text-warmgray hover:bg-powder-soft touch-target">
          <X className="h-5 w-5" />
        </button>
        <p className="font-display text-xl font-semibold text-graphite">Добро пожаловать в Conditera</p>
        <p className="mt-0.5 text-sm text-warmgray">Войдите или создайте персональный аккаунт</p>
        <div className="mt-4">
          <AuthTabs onDone={onClose} initialTab={initialTab} />
        </div>
      </div>
    </div>
  );
}

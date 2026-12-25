'use client';

// Страница /login: те же вкладки, что и в модальном окне, плюс обработка возвратов OAuth
// (?oauth_unavailable=… — провайдер не настроен, ?oauth_error=… — отказ провайдера/сессии).
import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { AuthTabs } from '@/components/auth-modal';

function LoginContent() {
  const sp = useSearchParams();

  // Начальная вкладка — из ?tab=…; вычисляем на первом рендере без эффектов.
  const initialTab: 'login' | 'register' | 'recover' = sp.get('tab') === 'register' ? 'register' : sp.get('tab') === 'recover' ? 'recover' : 'login';
  const unavailable = sp.get('oauth_unavailable');
  const oauthError = sp.get('oauth_error');

  useEffect(() => {
    // Toast-уведомления о возврате OAuth — одноразово при монтировании страницы.
    if (unavailable) {
      toast.error(`Вход через ${unavailable} не настроен в этой среде: секреты провайдера не заданы. Доступен вход по почте.`);
    }
    if (oauthError) {
      toast.error(oauthError);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- параметры читаются только при входе на страницу
  }, []);

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <h1 className="font-display text-2xl font-semibold text-graphite">Вход и регистрация</h1>
      <p className="mt-1 text-sm text-graphite-soft">
        Персональная учётная запись: один человек — один аккаунт. Вход по почте и через провайдеров (Яндекс, VK, Google).
      </p>
      <div className="mt-6 rounded-2xl border border-line bg-card p-6">
        <AuthTabs initialTab={initialTab} />
      </div>
      <p className="mt-4 text-xs text-warmgray">
        Восстановление пароля: одноразовый токен действует 1 час; после смены пароля все сессии завершаются.
      </p>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-md px-4 py-12 text-sm text-warmgray">Загрузка…</div>}>
      <LoginContent />
    </Suspense>
  );
}

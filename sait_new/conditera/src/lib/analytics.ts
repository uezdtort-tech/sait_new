// Отправка событий аналитики (ТЗ §17): безопасная обёртка — если счётчики не настроены
// или недоступны, вызов просто игнорируется. Персональные данные не передаются:
// только имя события и обезличенные параметры (категория, тип страницы).
type EventParams = Record<string, string | number | undefined>;

export function trackEvent(name: string, params: EventParams = {}): void {
  if (typeof window === 'undefined') return;
  const ymId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID;
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  try {
    if (ymId && typeof (window as unknown as { ym?: CallableFunction }).ym === 'function') {
      (window as unknown as { ym: CallableFunction }).ym(Number(ymId), 'reachGoal', name, params);
    }
    if (gaId && typeof (window as unknown as { gtag?: CallableFunction }).gtag === 'function') {
      (window as unknown as { gtag: CallableFunction }).gtag('event', name, params);
    }
  } catch {
    // аналитика не должна ломать пользовательский сценарий
  }
}

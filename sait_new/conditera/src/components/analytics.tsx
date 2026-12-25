// Подключение систем аналитики через переменные окружения (ТЗ §17).
// Без заданных ID ничего не рендерится — фиктивные счётчики не включаются.
// Конфигурация: NEXT_PUBLIC_YANDEX_METRIKA_ID, NEXT_PUBLIC_GA_ID в .env.local production-сервера.
// События для оценки органического трафика: view_item, to_conditer, begin_checkout,
// wish_submit, builder_submit, offer_send, order_paid — вызываются через
// trackEvent() из src/lib/analytics.ts; персональные данные в аналитику не передаются.
import Script from 'next/script';

export function Analytics() {
  const ymId = process.env.NEXT_PUBLIC_YANDEX_METRIKA_ID;
  const gaId = process.env.NEXT_PUBLIC_GA_ID;
  if (!ymId && !gaId) return null;
  return (
    <>
      {ymId && (
        <Script id="yandex-metrika" strategy="afterInteractive">
          {`(function(m,e,t,r,i,k,a){m[i]=m[i]||function(){(m[i].a=m[i].a||[]).push(arguments)};m[i].l=1*new Date();
k=e.createElement(t),a=e.getElementsByTagName(t)[0],k.async=1,k.src=r,a.parentNode.insertBefore(k,a)})
(window,document,'script','https://mc.yandex.ru/metrika/tag.js','ym');
ym(${ymId}, 'init', { clickmap:true, trackLinks:true, accurateTrackBounce:true, webvisor:false });`}
        </Script>
      )}
      {ymId && <noscript><img src={`https://mc.yandex.ru/watch/${ymId}`} alt="" style={{ position: 'absolute', left: '-9999px' }} /></noscript>}
      {gaId && (
        <>
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
          <Script id="ga4-init" strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${gaId}',{anonymize_ip:true});`}
          </Script>
        </>
      )}
    </>
  );
}

import { buildSeoMetadata } from '@/lib/seo';
export const metadata = buildSeoMetadata({ title: 'Конфиденциальность', description: 'Политика конфиденциальности Conditera: какие данные собирает платформа, как они используются и защищаются.', path: '/privacy' });

export default function PrivacyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-3xl font-bold text-graphite">Конфиденциальность</h1>
      <p className="mt-4 text-sm text-warmgray">Редакция 1.0 · 13 декабря 2026 · рабочая среда разработки</p>
      <section className="mt-6">
        <h2 className="text-xl font-semibold text-graphite">Какие данные собираются</h2>
        <p className="mt-2 text-graphite-700">
          Только необходимые для работы: учётная запись (почта, имя), контактные данные заказов, содержимое ваших обращений и проектов.
          Согласия версионируются и отзываются; документы хранятся приватно и выдаются по короткоживущим ссылкам с журналированием доступа.
        </p>
      </section>
      <section className="mt-6">
        <h2 className="text-xl font-semibold text-graphite">Голосовой ассистент</h2>
        <p className="mt-2 text-graphite-700">
          По умолчанию аудио не сохраняется. Транскрипт запроса обрабатывается для ответа; постоянное хранение включается только по явному
          согласию. Разрешение микрофона запрашивается браузером и может быть отозвано в любой момент.
        </p>
      </section>
      <section className="mt-6">
        <h2 className="text-xl font-semibold text-graphite">Секреты и логи</h2>
        <p className="mt-2 text-graphite-700">
          Сервисные ключи хранятся только на сервере (env/secret store) и не попадают в клиентский код. Логи не содержат паролей,
          токенов и полных персональных данных: адресаты уведомлений маскируются, запросы к базе знаний журналируются хешем.
        </p>
      </section>
    </div>
  );
}

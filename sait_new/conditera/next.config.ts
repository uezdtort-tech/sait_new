import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Внутренние вызовы к chat-сервису и БД — серверные; наружу публикуется только reverse proxy
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  // Самодостаточный вывод для деплоя (ZCode Sites): server.js + трассированные node_modules
  output: 'standalone',
  // socket.io chat-сервис слушает 127.0.0.1:3030; клиент ходит на основной origin —
  // проксируем polling-запросы (Next канонизирует /socket.io/ → /socket.io 308-редиректом,
  // поэтому destination корневого правила — со слэшем: engine.io отдаёт 404 без него).
  async rewrites() {
    return [
      { source: '/socket.io', destination: 'http://127.0.0.1:3030/socket.io/' },
      { source: '/socket.io/:path*', destination: 'http://127.0.0.1:3030/socket.io/:path*' },
    ];
  },
  // Маршруты предыдущей версии платформы: корректное перенаправление на содержательные
  // страницы обновлённого проекта (ТЗ 2.1.8–2.1.9). Фиктивные витрины старой версии
  // (тендеры, сертификаты, decor-shop и пр.) ведут на честные разделы /partners.
  async redirects() {
    return [
      { source: '/cake-builder', destination: '/constructor', permanent: true },
      { source: '/confectioners', destination: '/conditers', permanent: true },
      { source: '/services-shop', destination: '/catalog?type=service', permanent: true },
      { source: '/ready-made', destination: '/catalog', permanent: true },
      { source: '/promotions', destination: '/catalog', permanent: true },
      { source: '/blog', destination: '/recipes', permanent: true },
      { source: '/for-suppliers', destination: '/partners#suppliers', permanent: true },
      { source: '/decor-shop', destination: '/partners#suppliers', permanent: true },
      { source: '/supplier-shop', destination: '/partners#suppliers', permanent: true },
      { source: '/venues', destination: '/partners#venues', permanent: true },
      { source: '/corporate-events', destination: '/partners#corporate', permanent: true },
      { source: '/tenders', destination: '/partners#corporate', permanent: true },
      { source: '/gift-certificates', destination: '/partners#certificates', permanent: true },
      { source: '/telegram-bot', destination: '/partners#telegram', permanent: true },
      { source: '/dashboard', destination: '/cabinet', permanent: true },
      { source: '/help', destination: '/faq', permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'microphone=(self), camera=(), geolocation=(self)' },
        ],
      },
    ];
  },
};

export default nextConfig;

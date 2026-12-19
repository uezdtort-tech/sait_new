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

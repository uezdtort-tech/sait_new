import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Внутренние вызовы к chat-сервису и БД — серверные; наружу публикуется только reverse proxy
  serverExternalPackages: ['pg'],
  poweredByHeader: false,
  // Самодостаточный вывод для деплоя (ZCode Sites): server.js + трассированные node_modules
  output: 'standalone',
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

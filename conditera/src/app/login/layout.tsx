import type { Metadata } from 'next';
import { buildSeoMetadata } from '@/lib/seo';

// Личный/транзакционный маршрут (ТЗ §3): закрыт в robots.txt и помечен noindex
export const metadata: Metadata = buildSeoMetadata({ title: 'Login', description: 'Личный раздел платформы Conditera.', path: '/login', robots: 'noindex' });

export default function RouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}

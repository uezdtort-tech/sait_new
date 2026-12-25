import type { Metadata } from 'next';
import { buildSeoMetadata } from '@/lib/seo';

// Личный/транзакционный маршрут (ТЗ §3): закрыт в robots.txt и помечен noindex
export const metadata: Metadata = buildSeoMetadata({ title: 'Reset', description: 'Личный раздел платформы Conditera.', path: '/reset', robots: 'noindex' });

export default function RouteLayout({ children }: { children: React.ReactNode }) {
  return children;
}

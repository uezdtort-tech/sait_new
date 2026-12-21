#!/usr/bin/env python3
# Этапы 3-4 SEO: conditer (generateMetadata + JSON-LD + крошки), recipes, catalog.
from pathlib import Path

ROOT = Path('/home/z/my-project/sait_new/conditera')
PATCHED = []

def patch(relpath, old, new):
    p = ROOT / relpath
    s = p.read_text(encoding='utf-8')
    assert old in s, f'ANCHOR NOT FOUND in {relpath}: {old[:80]}...'
    assert s.count(old) == 1, f'ANCHOR NOT UNIQUE in {relpath}: {old[:80]}...'
    p.write_text(s.replace(old, new), encoding='utf-8')
    PATCHED.append(relpath)

# ================= conditer/[id]/page.tsx =================
F = 'src/app/conditer/[id]/page.tsx'

patch(F,
"""import Link from 'next/link';
import { notFound } from 'next/navigation';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Витрина кондитера (ТЗ 3.3), стиль референса: баннер, аватар-инициал, статистика
export default async function ConditerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser().catch(() => null);
  const conditer = await queryOne<{ id: string; display_name: string; city: string | null }>(
    `select p.id, p.display_name, p.city from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  );""",
"""import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { query, queryOne } from '@/lib/db';
import { currentUser } from '@/lib/http';
import { buildSeoMetadata, truncateDescription, absoluteUrl, jsonLdScript } from '@/lib/seo';
import { Breadcrumbs } from '@/components/breadcrumbs';
import { ProductCard, type ProductCardData } from '@/components/product-card';
import { BadgeCheck } from 'lucide-react';

export const dynamic = 'force-dynamic';

// Метаданные витрины кондитера (ТЗ §7): имя/мастерская, город, специализация — реальные факты.
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return buildSeoMetadata({ title: 'Кондитеры платформы', description: 'Витрины кондитеров и мастерских на платформе Conditera.', path: '/conditers' });
  const row = await queryOne<{ display_name: string; city: string | null; bio: string | null; offers: string }>(
    `select p.display_name, p.city, p.bio,
            (select count(*) from public.products pr where pr.conditer_id = p.id and pr.is_active and pr.moderation_state = 'approved') as offers
     from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  ).catch(() => null);
  if (!row) return buildSeoMetadata({ title: 'Кондитеры платформы', description: 'Витрины кондитеров и мастерских на платформе Conditera.', path: '/conditers' });
  const cityPart = row.city ? ` в ${row.city}` : '';
  const offersPart = Number(row.offers) > 0 ? ` В каталоге — ${row.offers} предложение(й): торты и десерты на заказ.` : '';
  const description = truncateDescription(`${row.display_name}${cityPart} — витрина на платформе Conditera. ${row.bio ?? ''}${offersPart}`);
  return buildSeoMetadata({ title: `${row.display_name}${cityPart} — торты и десерты`, description, path: `/conditer/${id}` });
}

// Витрина кондитера (ТЗ 3.3), стиль референса: баннер, аватар-инициал, статистика
export default async function ConditerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser().catch(() => null);
  const conditer = await queryOne<{ id: string; display_name: string; city: string | null; bio: string | null; role_slug: string }>(
    `select p.id, p.display_name, p.city, p.bio, r.slug as role_slug from public.profiles p
     join public.user_roles ur on ur.user_id = p.id join public.roles r on r.id = ur.role_id
     where p.id = $1 and r.slug in ('conditer','studio')`,
    [id]
  );""")

patch(F,
"""  const initial = conditer.display_name.trim().charAt(0).toUpperCase();

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      {/* Баннер исполнителя */}""",
"""  const initial = conditer.display_name.trim().charAt(0).toUpperCase();

  // Structured data (ТЗ §9): Person для частного кондитера, Organization для мастерской (studio) —
  // по фактической роли. Только реальные данные: имя, город, описание из профиля.
  const conditerLd = {
    '@context': 'https://schema.org',
    '@type': conditer.role_slug === 'studio' ? 'Organization' : 'Person',
    name: conditer.display_name,
    url: absoluteUrl(`/conditer/${conditer.id}`),
    ...(conditer.city ? { address: { '@type': 'PostalAddress', addressLocality: conditer.city } } : {}),
    ...(conditer.bio ? { description: conditer.bio } : {}),
  };

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <Breadcrumbs items={[
        { label: 'Главная', href: '/' },
        { label: 'Кондитеры', href: '/conditers' },
        { label: conditer.display_name },
      ]} />
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdScript(conditerLd)} />

      {/* Баннер исполнителя */}""")

print('OK:', PATCHED)

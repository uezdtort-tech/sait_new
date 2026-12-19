// Профиль и роли — полноценная страница: шапка с аватаром, личные данные, контакты
// и адрес по умолчанию, уведомления, безопасность, рабочие контексты, привязка Telegram.
import { currentUser } from '@/lib/http';
import { queryOne } from '@/lib/db';
import { redirect } from 'next/navigation';
import { ProfileView, type ProfileData } from '@/components/profile-view';
import { TelegramLinkCard } from '@/components/telegram-link-card';
import { listRoles } from '@/lib/rbac';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Профиль и роли' };

export default async function ProfilePage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet/profile');
  const profile = await queryOne<{
    display_name: string; avatar_url: string | null; bio: string | null; birth_date: string | null;
    city: string | null; phone: string | null; default_address: { city?: string; street?: string; note?: string } | null;
    preferred_contact: string; email_notifications: boolean; telegram_notifications: boolean;
    active_role_context: string; created_at: string;
  }>(
    `select display_name, avatar_url, bio, birth_date, city, phone, default_address,
            preferred_contact, email_notifications, telegram_notifications, active_role_context, created_at
     from public.profiles where id = $1`,
    [user.id]
  );
  const roles = await listRoles();
  const ownedRoles = user.roles;

  const view: ProfileData = {
    display_name: profile?.display_name ?? user.display_name,
    email: user.email,
    avatar_url: profile?.avatar_url ?? null,
    bio: profile?.bio ?? null,
    birth_date: profile?.birth_date ? new Date(profile.birth_date).toISOString().slice(0, 10) : null,
    city: profile?.city ?? null,
    phone: profile?.phone ?? null,
    default_address: profile?.default_address ?? null,
    preferred_contact: profile?.preferred_contact ?? 'app',
    email_notifications: profile?.email_notifications ?? true,
    telegram_notifications: profile?.telegram_notifications ?? true,
    active_role_context: user.active_role_context,
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
      <ProfileView profile={view} ownedRoles={ownedRoles} allRoleSlugs={roles} createdAt={profile?.created_at ?? new Date().toISOString()} />
      <TelegramLinkCard />
    </div>
  );
}

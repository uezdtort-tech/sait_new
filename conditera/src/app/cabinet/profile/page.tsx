import { currentUser } from '@/lib/http';
import { queryOne } from '@/lib/db';
import { redirect } from 'next/navigation';
import { ProfileForm } from '@/components/profile-form';
import { TelegramLinkCard } from '@/components/telegram-link-card';
import { listRoles } from '@/lib/rbac';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Профиль и роли' };

export default async function ProfilePage() {
  const user = await currentUser();
  if (!user) redirect('/login?next=/cabinet/profile');
  const profile = await queryOne<{ display_name: string; city: string | null; phone: string | null; active_role_context: string }>(
    `select display_name, city, phone, active_role_context from public.profiles where id = $1`,
    [user.id]
  );
  const roles = await listRoles();
  const ownedRoles = user.roles;
  const allRoleSlugs = roles.map((r) => r.slug);

  return (
    <div className="space-y-5">
      <ProfileForm
        initial={{
          display_name: profile?.display_name ?? user.display_name,
          city: profile?.city ?? '',
          phone: profile?.phone ?? '',
          active_role_context: user.active_role_context,
        }}
        ownedRoles={ownedRoles}
        allRoleSlugs={allRoleSlugs}
      />
      <TelegramLinkCard />
    </div>
  );
}

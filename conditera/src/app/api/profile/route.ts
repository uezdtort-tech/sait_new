// Профиль: обновление личных данных и активного контекста роли (UX-переключатель;
// фактические полномочия проверяются сервером отдельно, смена назначения роли — только админом).
// Поля профиля v2: био, дата рождения, адрес по умолчанию, способ связи, уведомления.
import { withTransaction, queryOne } from '@/lib/db';
import { apiHandler, currentUser, HTTP, ok } from '@/lib/http';
import { setActiveRoleContext, logAudit } from '@/lib/rbac';

export async function PATCH(req: Request) {
  return apiHandler(req, { mutate: true }, async () => {
    const user = await currentUser();
    if (!user) return HTTP.unauthorized();
    const body = await req.json().catch(() => null);
    if (!body) return HTTP.badRequest('Пустой запрос');

    if (body.display_name !== undefined) {
      const name = String(body.display_name).trim();
      if (!name || name.length > 120) return HTTP.badRequest('Некорректное имя');
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set display_name = $2, updated_at = now() where id = $1`, [user.id, name]);
        await c.query(`update auth.users set raw_user_meta_data = raw_user_meta_data || $2::jsonb where id = $1`, [user.id, JSON.stringify({ display_name: name })]);
      });
    }
    if (body.city !== undefined) {
      const city = String(body.city).trim().slice(0, 120) || null;
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set city = $2, updated_at = now() where id = $1`, [user.id, city]);
      });
    }
    if (body.phone !== undefined) {
      const phone = String(body.phone).trim() || null;
      if (phone && !/^\+?[0-9()\s-]{6,20}$/.test(phone)) return HTTP.badRequest('Некорректный телефон');
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set phone = $2, updated_at = now() where id = $1`, [user.id, phone]);
      });
    }
    if (body.bio !== undefined) {
      const bio = String(body.bio).trim().slice(0, 1000) || null;
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set bio = $2, updated_at = now() where id = $1`, [user.id, bio]);
      });
    }
    if (body.birth_date !== undefined) {
      const raw = String(body.birth_date).trim() || null;
      let birthDate: string | null = null;
      if (raw) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) return HTTP.badRequest('Некорректная дата рождения (ГГГГ-ММ-ДД)');
        const age = (Date.now() - Date.parse(raw)) / (365.25 * 24 * 3600 * 1000);
        if (age < 0 || age > 120) return HTTP.badRequest('Некорректная дата рождения');
        birthDate = raw;
      }
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set birth_date = $2, updated_at = now() where id = $1`, [user.id, birthDate]);
      });
    }
    if (body.default_address !== undefined) {
      const a = body.default_address;
      if (a === null || (a && typeof a === 'object' && !Array.isArray(a))) {
        const addr = a && {
          city: String(a.city ?? '').trim().slice(0, 120) || undefined,
          street: String(a.street ?? '').trim().slice(0, 200) || undefined,
          note: String(a.note ?? '').trim().slice(0, 300) || undefined,
        };
        const value = addr && (addr.city || addr.street || addr.note) ? addr : null;
        await withTransaction(async (c) => {
          await c.query(`update public.profiles set default_address = $2::jsonb, updated_at = now() where id = $1`, [user.id, value ? JSON.stringify(value) : null]);
        });
      } else {
        return HTTP.badRequest('Некорректный адрес');
      }
    }
    if (body.preferred_contact !== undefined) {
      const v = String(body.preferred_contact);
      if (!['app', 'email', 'phone', 'telegram'].includes(v)) return HTTP.badRequest('Некорректный способ связи');
      await withTransaction(async (c) => {
        await c.query(`update public.profiles set preferred_contact = $2, updated_at = now() where id = $1`, [user.id, v]);
      });
    }
    for (const flag of ['email_notifications', 'telegram_notifications'] as const) {
      if (body[flag] !== undefined) {
        const v = body[flag] === true;
        await withTransaction(async (c) => {
          await c.query(`update public.profiles set ${flag} = $2, updated_at = now() where id = $1`, [user.id, v]);
        });
      }
    }
    if (body.active_role_context !== undefined) {
      const roleSlug = String(body.active_role_context);
      const applied = await setActiveRoleContext(user.id, roleSlug);
      if (!applied) return HTTP.forbidden('Роль не назначена этому пользователю', 'ROLE_NOT_ASSIGNED');
      await logAudit(user.id, 'profile.role_context_switch', 'user', user.id, { role: roleSlug });
    }
    await logAudit(user.id, 'profile.update', 'user', user.id);
    const updated = await queryOne<{
      display_name: string; city: string | null; phone: string | null; bio: string | null;
      birth_date: string | null; default_address: { city?: string; street?: string; note?: string } | null;
      preferred_contact: string; email_notifications: boolean; telegram_notifications: boolean;
      avatar_url: string | null; active_role_context: string;
    }>(
      `select display_name, city, phone, bio, birth_date, default_address, preferred_contact,
              email_notifications, telegram_notifications, avatar_url, active_role_context
       from public.profiles where id = $1`,
      [user.id]
    );
    return ok({ profile: updated, message: 'Профиль обновлён' });
  });
}

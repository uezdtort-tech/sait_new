'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api-client';

// Избранное для кондитера (таблица favorite_conditers, §2 ТЗ первый уровень).
// initial приходит с сервера (server component вычислил состояние) — без лишнего
// запроса у анонимов, чтобы консоль не шумела 401. Не вошедшему — приглашение войти.
export function FavoriteConditerButton({ conditerId, initial = false }: { conditerId: string; initial?: boolean }) {
  const router = useRouter();
  const [fav, setFav] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    const me = await apiGet<{ user: unknown }>('/api/auth/me');
    if (!me.ok || !me.data.user) {
      setBusy(false);
      toast('Добавление в избранное — после входа', { description: 'Избранное хранится в вашей учётной записи.' });
      router.push('/login?next=/conditers');
      return;
    }
    const res = await apiPost<{ favorite: boolean; message: string }>('/api/favorites/conditer', { conditer_id: conditerId });
    setBusy(false);
    if (res.ok) {
      setFav(res.data.favorite);
      toast.success(res.data.message);
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      aria-pressed={fav}
      aria-label={fav ? 'Убрать кондитера из избранного' : 'Добавить кондитера в избранное'}
      className="flex items-center justify-center rounded-full bg-white/95 p-2 shadow-sm backdrop-blur touch-target hover:text-berry focus-visible:outline-berry"
      style={{ color: fav ? 'var(--color-berry)' : undefined }}
    >
      <Heart className={`h-4.5 w-4.5 ${fav ? 'fill-berry text-berry' : 'text-graphite-soft'}`} />
    </button>
  );
}

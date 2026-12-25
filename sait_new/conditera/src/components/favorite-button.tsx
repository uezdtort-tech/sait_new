'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Heart } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiPost } from '@/lib/api-client';

// Сердечко карточки: реальное избранное (таблица favorites). Не вошедшему — приглашение войти.
export function FavoriteButton({ productId, initial = false, size = 'card' }: { productId: string; initial?: boolean; size?: 'card' | 'page' }) {
  const router = useRouter();
  const [fav, setFav] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function toggle(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    // не вошедшему: сначала проверяем сессию, чтобы показать понятное сообщение
    const me = await apiGet<{ user: unknown }>('/api/auth/me');
    if (!me.ok || !me.data.user) {
      setBusy(false);
      toast('Добавление в избранное — после входа', { description: 'Избранное хранится в вашей учётной записи.' });
      router.push('/login?next=/catalog');
      return;
    }
    const res = await apiPost<{ favorite: boolean; message: string }>('/api/favorites', { product_id: productId });
    setBusy(false);
    if (res.ok) {
      setFav(res.data.favorite);
      toast.success(res.data.message);
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  const dim = size === 'page' ? 'h-6 w-6' : 'h-4.5 w-4.5';

  return (
    <button
      onClick={toggle}
      disabled={busy}
      aria-pressed={fav}
      aria-label={fav ? 'Убрать из избранного' : 'Добавить в избранное'}
      className={`flex items-center justify-center rounded-full bg-white shadow-sm touch-target ${size === 'page' ? 'p-2.5' : 'p-2'} ${fav ? 'text-berry' : 'text-graphite-soft hover:text-berry'}`}
    >
      <Heart className={`${dim} ${fav ? 'fill-berry' : ''}`} />
    </button>
  );
}

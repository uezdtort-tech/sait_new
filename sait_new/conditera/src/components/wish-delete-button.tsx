'use client';

// Удаление собственного желания из истории: подтверждение, вызов DELETE /api/wishes/[id],
// обновление списка. Владелец проверяется на сервере (и в RLS).
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Trash2 } from 'lucide-react';
import { apiDelete } from '@/lib/api-client';
import { toast } from 'sonner';

export function WishDeleteButton({ wishId }: { wishId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function remove() {
    if (!window.confirm('Удалить это желание из истории? Действие необратимо.')) return;
    setBusy(true);
    const res = await apiDelete<{ deleted: boolean; id: string }>(`/api/wishes/${wishId}`);
    setBusy(false);
    if (res.ok) {
      toast.success('Желание удалено из истории');
      router.refresh();
    } else {
      toast.error(res.error.message);
    }
  }

  return (
    <button
      onClick={remove}
      disabled={busy}
      className="rounded-lg p-2 text-warmgray hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
      title="Удалить желание"
      aria-label="Удалить желание из истории"
    >
      <Trash2 className="h-4 w-4" aria-hidden />
    </button>
  );
}

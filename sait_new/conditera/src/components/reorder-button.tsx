'use client';

// Повтор заказа («Заказать снова», ТЗ Блок 5): кладёт состав завершённого товарного заказа
// обратно в корзину. Сервер при checkout повторно сверит цены и доступность — клиентская
// копия в корзине не является окончательной ценой.
import { useRouter } from 'next/navigation';
import { RotateCcw } from 'lucide-react';
import { useCartStore, type CartItem } from '@/lib/cart-store';
import { toast } from 'sonner';

export type ReorderItem = {
  productId: string; slug: string; title: string; priceMinor: number; qty: number;
  conditerId: string; conditerName: string;
};

export function ReorderButton({ items }: { items: ReorderItem[] }) {
  const router = useRouter();
  const add = useCartStore((s) => s.add);

  function reorder() {
    let added = 0;
    for (const it of items) {
      if (!it.productId || !it.priceMinor) continue;
      add({ productId: it.productId, slug: it.slug, title: it.title, priceMinor: it.priceMinor, qty: it.qty, conditerId: it.conditerId, conditerName: it.conditerName } as CartItem);
      added += it.qty;
    }
    if (added === 0) {
      toast.error('Не удалось повторить заказ: позиции больше недоступны');
      return;
    }
    toast.success(`Позиции добавлены в корзину (${added} шт.) — проверьте состав и оформите заказ`);
    router.push('/checkout');
  }

  return (
    <button
      onClick={reorder}
      className="inline-flex items-center gap-1.5 rounded-lg border border-berry px-3 py-1.5 text-xs font-medium text-berry-deep hover:bg-berry-tint touch-target"
      title="Добавить тот же состав в корзину"
    >
      <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Заказать снова
    </button>
  );
}

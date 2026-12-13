'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { useCartStore, type CartItem } from '@/lib/cart-store';

export function AddToCart({ product }: { product: Omit<CartItem, 'qty'> }) {
  const router = useRouter();
  const add = useCartStore((s) => s.add);
  const [qty, setQty] = useState(1);

  function handleAdd() {
    add({ ...product, qty });
    toast.success('Добавлено в корзину');
    router.refresh();
  }

  return (
    <div className="flex items-center gap-3">
      <label className="text-sm text-graphite-600" htmlFor="qty">Кол-во</label>
      <input
        id="qty"
        type="number"
        min={1}
        max={99}
        value={qty}
        onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
        className="w-20 rounded-lg border border-cream-300 bg-white p-2 text-sm"
      />
      <button
        onClick={handleAdd}
        className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-berry-600 px-6 py-3 font-medium text-white hover:bg-berry-700 touch-target"
      >
        <ShoppingCart className="h-5 w-5" aria-hidden /> В корзину
      </button>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { useCartStore, type CartItem } from '@/lib/cart-store';

// Добавление в корзину с выбором количества (страница товара)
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
      <div className="flex items-center gap-1 rounded-full border border-line bg-card px-1" aria-label="Количество">
        <button type="button" onClick={() => setQty(Math.max(1, qty - 1))} className="flex h-10 w-10 items-center justify-center rounded-full text-graphite-soft hover:bg-milk-deep touch-target" aria-label="Уменьшить количество">−</button>
        <input
          id="qty"
          type="number"
          min={1}
          max={99}
          value={qty}
          onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
          className="w-10 border-0 bg-transparent text-center text-sm font-semibold text-graphite outline-none"
          aria-label="Количество"
        />
        <button type="button" onClick={() => setQty(qty + 1)} className="flex h-10 w-10 items-center justify-center rounded-full text-graphite-soft hover:bg-milk-deep touch-target" aria-label="Увеличить количество">+</button>
      </div>
      <button onClick={handleAdd} className="btn-primary flex-1">
        <ShoppingCart className="h-5 w-5" aria-hidden /> В корзину
      </button>
    </div>
  );
}

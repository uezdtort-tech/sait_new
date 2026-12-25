'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ShoppingCart } from 'lucide-react';
import { toast } from 'sonner';
import { useCartStore, type CartItem } from '@/lib/cart-store';

// Кнопка «В корзину» карточки: добавляет 1 позицию (количество меняется в корзине)
export function AddToCartButton({ product, label = 'В корзину', full = true }: { product: Omit<CartItem, 'qty'>; label?: string; full?: boolean }) {
  const router = useRouter();
  const add = useCartStore((s) => s.add);
  const [added, setAdded] = useState(false);

  function handleAdd() {
    add({ ...product, qty: 1 });
    toast.success('Добавлено в корзину');
    setAdded(true);
    setTimeout(() => setAdded(false), 1500);
    router.refresh();
  }

  return (
    <button
      onClick={handleAdd}
      className={`btn-primary !min-h-0 py-2.5 text-sm ${full ? 'w-full' : ''}`}
      aria-label={`Добавить «${product.title}» в корзину`}
    >
      <ShoppingCart className="h-4 w-4" aria-hidden />
      {added ? 'В корзине ✓' : label}
    </button>
  );
}

// Корзина — клиентское состояние (Zustand). Сервер при checkout повторно проверяет цены.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type CartItem = {
  productId: string;
  slug: string;
  title: string;
  priceMinor: number;
  qty: number;
  conditerId: string;
  conditerName: string;
  photo?: string; // миниатюра для drawer корзины; цены серверно проверяются при оформлении
};

type CartState = {
  items: CartItem[];
  add: (item: CartItem) => void;
  remove: (productId: string) => void;
  setQty: (productId: string, qty: number) => void;
  clear: () => void;
};

export const useCartStore = create<CartState>()(
  persist(
    (set) => ({
      items: [],
      add: (item) =>
        set((state) => {
          const existing = state.items.find((i) => i.productId === item.productId);
          if (existing) {
            return { items: state.items.map((i) => (i.productId === item.productId ? { ...i, qty: i.qty + item.qty } : i)) };
          }
          return { items: [...state.items, item] };
        }),
      remove: (productId) => set((state) => ({ items: state.items.filter((i) => i.productId !== productId) })),
      setQty: (productId, qty) =>
        set((state) => ({
          items: state.items.map((i) => (i.productId === productId ? { ...i, qty: Math.max(1, qty) } : i)),
        })),
      clear: () => set({ items: [] }),
    }),
    { name: 'conditera-cart' }
  )
);

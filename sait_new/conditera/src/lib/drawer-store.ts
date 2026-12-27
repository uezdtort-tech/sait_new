/*
  Единое состояние выдвижных панелей (Drawer) платформы.
  Открыта может быть только одна панель: повторное открытие той же — закрывает её,
  открытие другой — переключает содержимое без дублирования. Содержимое (payload)
  передаётся при открытии (например, текущие параметры каталога для фильтров).
*/
import { create } from 'zustand';

export type DrawerId = 'nav' | 'profile' | 'cart' | 'filters';

type DrawerState = {
  open: DrawerId | null;
  payload: Record<string, unknown> | null;
  openDrawer: (id: DrawerId, payload?: Record<string, unknown>) => void;
  close: () => void;
  toggle: (id: DrawerId, payload?: Record<string, unknown>) => void;
};

export const useDrawerStore = create<DrawerState>((set) => ({
  open: null,
  payload: null,
  openDrawer: (id, payload) => set({ open: id, payload: payload ?? null }),
  close: () => set({ open: null }),
  toggle: (id, payload) =>
    set((s) => (s.open === id ? { open: null, payload: null } : { open: id, payload: payload ?? null })),
}));

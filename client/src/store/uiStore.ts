import { create } from "zustand";

interface UIStoreState {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  settingsBeginnerMode: boolean;
  setSettingsBeginnerMode: (beginnerMode: boolean) => void;
}

export const useUIStore = create<UIStoreState>((set) => ({
  sidebarCollapsed: false,
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  settingsBeginnerMode: true,
  setSettingsBeginnerMode: (settingsBeginnerMode) => set({ settingsBeginnerMode }),
}));

import { create } from 'zustand';
import { getSavedState, saveState, type SavedViewState } from '../bridge/vscodeApi';
import type { ScrollAnchor } from '../editor/applyRemote';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  resolve: (value: boolean) => void;
}

export interface ScrollRequest {
  seq: number;
  anchor: ScrollAnchor;
  fromLang: string;
}

interface UiState {
  settingsOpen: boolean;
  confirm: ConfirmRequest | null;
  hoveredBlockId: string | null;
  activeBlockId: string | null;
  selectedBlock: { blockId: string; lang: string } | null;
  scrollRequest: ScrollRequest | null;
  dismissedBanners: Record<string, boolean>;
  openSettings: () => void;
  closeSettings: () => void;
  requestConfirm: (request: Omit<ConfirmRequest, 'resolve'>) => Promise<boolean>;
  resolveConfirm: (value: boolean) => void;
  setHoveredBlock: (blockId: string | null) => void;
  setActiveBlock: (blockId: string | null) => void;
  setSelectedBlock: (block: { blockId: string; lang: string } | null) => void;
  requestScroll: (anchor: ScrollAnchor, fromLang: string) => void;
  dismissBanner: (id: string) => void;
}

export const useUiStore = create<UiState>((set, get) => ({
  settingsOpen: false,
  confirm: null,
  hoveredBlockId: null,
  activeBlockId: null,
  selectedBlock: null,
  scrollRequest: null,
  dismissedBanners: getSavedState<SavedViewState>()?.dismissedBanners ?? {},
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  requestConfirm: (request) =>
    new Promise<boolean>((resolve) => {
      set({ confirm: { ...request, resolve } });
    }),
  resolveConfirm: (value) => {
    const confirm = get().confirm;
    if (confirm) {
      confirm.resolve(value);
      set({ confirm: null });
    }
  },
  setHoveredBlock: (blockId) => set({ hoveredBlockId: blockId }),
  setActiveBlock: (blockId) => set({ activeBlockId: blockId }),
  setSelectedBlock: (block) => set({ selectedBlock: block }),
  requestScroll: (anchor, fromLang) =>
    set((state) => ({
      scrollRequest: {
        seq: (state.scrollRequest?.seq ?? 0) + 1,
        anchor,
        fromLang,
      },
    })),
  dismissBanner: (id) =>
    set((state) => {
      const dismissedBanners = { ...state.dismissedBanners, [id]: true };
      const saved = getSavedState<SavedViewState>() ?? {};
      saveState({ ...saved, dismissedBanners });
      return { dismissedBanners };
    }),
}));

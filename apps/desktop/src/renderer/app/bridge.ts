import type { MyNoteBridge } from '../../shared/bridge';

declare global {
  interface Window {
    /** Set by the preload in the desktop app; absent in the browser preview (`pnpm dev:web`). */
    mynote?: MyNoteBridge;
  }
}

export const bridge: MyNoteBridge | undefined = window.mynote;

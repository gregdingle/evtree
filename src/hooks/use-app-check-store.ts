"use client";

import { create } from "zustand";

/**
 * Whether Firebase App Check failed to validate this browser, kept current by
 * an onTokenChanged listener on the builder page.
 *
 * NOTE: Firebase enforces App Check server-side, so when it fails, requests
 * to Firebase (such as AI) are rejected. This lets the UI disable AI features
 * up front instead of failing on use. Not persisted: it is checked on each load.
 */
type AppCheckState = {
  hasFailed: boolean;
  setHasFailed: (hasFailed: boolean) => void;
};

export const AI_UNAVAILABLE_TOOLTIP = `AI is unavailable because \nthis browser could not be \nverified by Firebase App Check`;

export const useAppCheckStore = create<AppCheckState>()((set) => ({
  hasFailed: false,
  setHasFailed: (hasFailed) => set({ hasFailed }),
}));

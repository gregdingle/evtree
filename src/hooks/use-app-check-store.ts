"use client";

import { create } from "zustand";

/**
 * Whether Firebase App Check validated this browser, set by the builder page.
 *
 * NOTE: Firebase enforces App Check server-side, so when it fails, requests
 * to Firebase (such as AI) are rejected. This lets the UI say so up front
 * instead of failing on use. Not persisted: it is checked on each load.
 */
type AppCheckState = {
  /** A short reason, or null when App Check passed or has not run */
  failure: string | null;
  setFailure: (failure: string | null) => void;
};

export const useAppCheckStore = create<AppCheckState>()((set) => ({
  failure: null,
  setFailure: (failure) => set({ failure }),
}));

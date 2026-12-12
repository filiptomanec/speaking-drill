"use client";

import { useSyncExternalStore } from "react";

/** Drill preferences kept in this browser (localStorage). */
export type DrillSettings = {
  /** Beeps and verdict tones (and vibration where supported). */
  sounds: boolean;
  /** Voice mode: read "Řekni to takhle" aloud after the verdict. */
  autoPlayTarget: boolean;
  /** Voice mode: start recording the repeat on its own (it also ends on its own after a pause). */
  autoRecordRepeat: boolean;
};

export const DEFAULT_SETTINGS: DrillSettings = { sounds: true, autoPlayTarget: true, autoRecordRepeat: true };
const KEY = "drill-settings-v1";

let current: DrillSettings | null = null;
const listeners = new Set<() => void>();

function read(): DrillSettings {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<DrillSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function getSettings(): DrillSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  current ??= read();
  return current;
}

export function updateSettings(patch: Partial<DrillSettings>) {
  current = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* private mode: keep it for this page only */
  }
  listeners.forEach((l) => l());
}

/** For tests: forget the cached value so the next read comes from localStorage again. */
export function resetSettingsCache() {
  current = null;
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSettings(): DrillSettings {
  return useSyncExternalStore(subscribe, getSettings, () => DEFAULT_SETTINGS);
}

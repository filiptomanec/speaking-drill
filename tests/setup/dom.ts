import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";
import { resetSettingsCache } from "@/components/trainer/settings";

// Drill settings live in localStorage behind a module cache: every test starts from the defaults.
beforeEach(() => {
  localStorage.clear();
  resetSettingsCache();
});
afterEach(() => cleanup());

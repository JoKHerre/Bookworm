import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";
import { onUnauthorized } from "../api/client";

afterEach(() => {
  cleanup();
  onUnauthorized(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

import { useSyncExternalStore } from "react";
import { isBranchName } from "../../shared/branches";

const KEY = "homeBranch";
const listeners = new Set<() => void>();
// used only when the browser blocks storage, so the choice lasts until a reload
let unsaved = "";

function normalizeBranch(value: string | null): string {
  return value && isBranchName(value) ? value : "";
}

function read(): string {
  try {
    return normalizeBranch(localStorage.getItem(KEY));
  } catch {
    return unsaved;
  }
}

function notify() {
  listeners.forEach((listener) => listener());
}

function onStorage(event: StorageEvent) {
  if (event.key === KEY || event.key === null) {
    notify();
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0 && typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function useHomeBranch() {
  const branch = useSyncExternalStore(subscribe, read);

  function setBranch(next: string) {
    const value = normalizeBranch(next);
    try {
      localStorage.setItem(KEY, value);
      unsaved = "";
    } catch {
      unsaved = value;
    }
    notify();
  }

  return [branch, setBranch] as const;
}

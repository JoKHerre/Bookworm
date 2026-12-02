import { useSyncExternalStore } from "react";

const KEY = "homeBranch";
const listeners = new Set<() => void>();
// used when the browser blocks storage, so the choice lasts until a reload
let unsaved = "";

function read() {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return unsaved;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useHomeBranch() {
  const branch = useSyncExternalStore(subscribe, read);

  function setBranch(next: string) {
    unsaved = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // keep the unsaved choice
    }
    listeners.forEach((listener) => listener());
  }

  return [branch, setBranch] as const;
}

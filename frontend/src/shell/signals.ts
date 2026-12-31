import { createSignal, onCleanup } from "solid-js";
import type { LocalConflictState } from "../document/editSession.ts";

export interface StorageAlert {
  message: string;
  kind: string;
  code: string;
}

export function createIndicators() {
  const [saving, setSaving] = createSignal({ pending: 0, failure: "" });
  const [sync, setSync] = createSignal({ label: "仅本地", error: false });
  const [storageAlert, setStorageAlert] = createSignal<StorageAlert | null>(
    null,
  );
  const [localConflict, setLocalConflict] =
    createSignal<LocalConflictState | null>(null);
  // Only mounted rows subscribe. The outline itself stays a plain indexed Map.
  const titles = new Map<string, Set<(value: string) => void>>();
  function title(id: string, initial: string) {
    const [read, write] = createSignal(initial);
    const listeners = titles.get(id) ?? new Set<(value: string) => void>();
    titles.set(id, listeners);
    listeners.add(write);
    onCleanup(() => {
      listeners.delete(write);
      if (!listeners.size) titles.delete(id);
    });
    return read;
  }
  function rename(id: string, value: string) {
    titles.get(id)?.forEach((update) => update(value));
  }
  return {
    saving,
    setSaving,
    sync,
    setSync,
    storageAlert,
    setStorageAlert,
    localConflict,
    setLocalConflict,
    title,
    rename,
  };
}

import { createSignal, onCleanup } from "solid-js";

export function createIndicators() {
  const [saving, setSaving] = createSignal({ pending: 0, failure: "" });
  const [sync, setSync] = createSignal({ label: "仅本地", error: false });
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
  return { saving, setSaving, sync, setSync, title, rename };
}

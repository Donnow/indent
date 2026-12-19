export interface ChangeNotifier {
  subscribe(listener: () => void): () => void;
  notify(): void;
}

export function createNotifier(): ChangeNotifier {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    notify() {
      for (const listener of [...listeners]) {
        try {
          listener();
        } catch {
          listeners.delete(listener);
        }
      }
    },
  };
}

export interface TabCommitSignal {
  tabId: string;
  dbName: string;
  instanceId: string | null;
  rev: number;
  epoch: number;
  syncChanged?: boolean;
}

export interface TabCoordinator {
  readonly tabId: string;
  notifyCommit(payload: Omit<TabCommitSignal, "tabId" | "dbName">): void;
  dispose(): void;
}

/**
 * Coordinates same-origin, same-account tabs via BroadcastChannel (with
 * localStorage `storage` event fallback). Carries only revision metadata,
 * never note content or credentials.
 */
export function createTabCoordinator(
  dbName: string,
  onCommit: (signal: TabCommitSignal) => void,
): TabCoordinator {
  const tabId = crypto.randomUUID();
  const channelName = "indent-db:" + dbName;
  const storageKey = "indent-ping:" + dbName;
  const listeners = new AbortController();
  let channel: BroadcastChannel | null = null;

  function handleIncoming(raw: unknown) {
    if (!raw || typeof raw !== "object") return;
    const msg = raw as Partial<TabCommitSignal>;
    if (
      msg.tabId === tabId ||
      msg.dbName !== dbName ||
      typeof msg.rev !== "number"
    )
      return;
    onCommit({
      tabId: String(msg.tabId || ""),
      dbName,
      instanceId: typeof msg.instanceId === "string" ? msg.instanceId : null,
      rev: msg.rev,
      epoch: typeof msg.epoch === "number" ? msg.epoch : 0,
      syncChanged: Boolean(msg.syncChanged),
    });
  }

  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(channelName);
      channel.onmessage = (event) => handleIncoming(event.data);
    } catch {
      channel = null;
    }
  }

  // Fallback for environments where BroadcastChannel is unavailable.
  if (!channel && typeof window !== "undefined") {
    window.addEventListener(
      "storage",
      (event) => {
        if (event.key !== storageKey || !event.newValue) return;
        try {
          handleIncoming(JSON.parse(event.newValue));
        } catch {
          // Ignore malformed external storage payloads.
        }
      },
      { signal: listeners.signal },
    );
  }

  function notifyCommit(payload: Omit<TabCommitSignal, "tabId" | "dbName">) {
    const message: TabCommitSignal = {
      tabId,
      dbName,
      instanceId: payload.instanceId,
      rev: payload.rev,
      epoch: payload.epoch,
      syncChanged: payload.syncChanged,
    };
    if (channel) {
      try {
        channel.postMessage(message);
        return;
      } catch {
        // Fall through to storage fallback when channel is closed.
      }
    }
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ ...message, nonce: Math.random() }),
      );
    } catch {
      // Storage quota or private-mode restrictions; tab catch-up falls back to focus/CAS.
    }
  }

  function dispose() {
    listeners.abort();
    try {
      channel?.close();
    } catch {
      // Ignore close error on already-closed channel.
    }
    channel = null;
  }

  return { tabId, notifyCommit, dispose };
}

export interface SyncLeader {
  isLeader(): boolean;
  acquire(): void;
  release(): void;
  dispose(): void;
}

/**
 * Single foreground cloud-sync executor lease per local database via Web Locks.
 * Releasing on background/pagehide lets another visible tab take over
 * immediately; browser crash automatically frees the lock.
 */
export function createSyncLeader(
  dbName: string,
  callbacks: { onGrant(): void; onRelease(): void },
): SyncLeader {
  const lockName = "indent-sync:" + dbName;
  let held = false;
  let wanted = false;
  let disposed = false;
  let releaseLock: (() => void) | null = null;
  let pendingRequest: AbortController | null = null;

  function acquire() {
    if (disposed || wanted) return;
    wanted = true;
    if (typeof navigator === "undefined" || !navigator.locks?.request) {
      held = true;
      callbacks.onGrant();
      return;
    }
    const controller = new AbortController();
    pendingRequest = controller;
    void navigator.locks
      .request(
        lockName,
        { mode: "exclusive", signal: controller.signal },
        () =>
          new Promise<void>((resolve) => {
            if (pendingRequest === controller) pendingRequest = null;
            if (!wanted || disposed) {
              resolve();
              return;
            }
            held = true;
            releaseLock = () => {
              releaseLock = null;
              if (held) {
                held = false;
                callbacks.onRelease();
              }
              resolve();
            };
            callbacks.onGrant();
          }),
      )
      .catch(() => {
        if (pendingRequest === controller) pendingRequest = null;
      });
  }

  function release() {
    wanted = false;
    if (pendingRequest) {
      pendingRequest.abort();
      pendingRequest = null;
    }
    if (releaseLock) {
      releaseLock();
    } else if (held) {
      held = false;
      callbacks.onRelease();
    }
  }

  function dispose() {
    disposed = true;
    release();
  }

  return {
    isLeader: () => held,
    acquire,
    release,
    dispose,
  };
}

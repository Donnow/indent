interface BackupSource {
  pending: number;
  failure: string;
  db: { backup(): Promise<unknown> };
  message(text: string): void;
}
export function createBackupScheduler(app: BackupSource) {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  function scheduleBackup() {
    if (disposed) return;
    dirty = true;
    if (!timer && !document.hidden) timer = setTimeout(checkpoint, 300000);
  }
  function setVisibility(hidden: boolean) {
    if (hidden) {
      clearTimeout(timer);
      timer = null;
    } else if (dirty) scheduleBackup();
  }
  async function checkpoint() {
    if (disposed) return;
    clearTimeout(timer);
    timer = null;
    if (app.failure) return;
    if (app.pending || document.hidden) {
      scheduleBackup();
      return;
    }
    dirty = false;
    try {
      await app.db.backup();
    } catch {
      dirty = true;
      app.message("自动备份失败，请导出 JSON");
    }
  }

  return {
    scheduleBackup,
    setVisibility,
    checkpoint,
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}

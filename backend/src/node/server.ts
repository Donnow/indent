import { createSyncApp, type SyncAppOptions } from "../app.ts";
import { createNotifier } from "../notifier.ts";
import { createNodeServer } from "./http.ts";
import { syncRepository, type Database } from "../storage/repository.ts";

type ServerOptions = Pick<SyncAppOptions, "origin" | "maxBodyBytes"> & {
  token: string;
  live?: boolean;
};

export function serve(db: Database, options: ServerOptions) {
  const app = createSyncApp({
    repository: syncRepository(db),
    token: options.token,
    origin: options.origin,
    maxBodyBytes: options.maxBodyBytes ?? 96 * 1024 * 1024,
    notifier: options.live === false ? undefined : createNotifier(),
  });
  return createNodeServer((request) => Promise.resolve(app.fetch(request)));
}

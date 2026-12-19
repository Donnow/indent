import { createSyncApp } from "./app.ts";
import { syncRepository, type Database } from "./storage/repository.ts";

interface Bindings {
  DB?: Database;
  SYNC_TOKEN?: string;
  APP_ORIGIN?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> | Response };
}
const app = createSyncApp();
export default {
  fetch(request: Request, env: Bindings) {
    if (env.ASSETS && new URL(request.url).pathname !== "/api/sync")
      return env.ASSETS.fetch(request);
    return app.fetch(request, {
      repository: env.DB ? syncRepository(env.DB) : undefined,
      token: env.SYNC_TOKEN,
      origin: env.APP_ORIGIN,
    });
  },
};

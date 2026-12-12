import { api } from "./api.js";
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/api/sync") return env.ASSETS.fetch(request);
    return api(request, env.DB, env.SYNC_TOKEN);
  },
};

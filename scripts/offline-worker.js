/* global self, caches, location, files, version */
// Only immutable app files and the empty shell. Never cache an API response,
// user data, or an identity provider redirect.
const prefix = "indent-shell-";
const name = prefix + version;
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(name);
      await cache.addAll(
        files.map(
          (path) =>
            new Request(path, {
              credentials: "same-origin",
              redirect: "error",
              cache: "reload",
            }),
        ),
      );
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith(prefix) && key !== name) await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (
    req.method !== "GET" ||
    url.origin !== location.origin ||
    url.search ||
    !files.includes(url.pathname)
  )
    return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(name);
      if (url.pathname === "/") {
        try {
          return await fetch(req);
        } catch {
          return (await cache.match("/")) || Response.error();
        }
      }
      return (await cache.match(req)) || fetch(req);
    })(),
  );
});

const SHELL_CACHE = "printsafe-shell-v1";
const SHARE_CACHE = "printsafe-shared-incoming";

const PRECACHE_ASSETS = [
  "/",
  "/manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== SHELL_CACHE && k !== SHARE_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // 1. Intercept OS Share Target POST (/share-target)
  if (event.request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const files = formData.getAll("shared_files");
          const title = formData.get("title") || "";
          const text = formData.get("text") || "";
          const sharedUrl = formData.get("url") || "";

          const cache = await caches.open(SHARE_CACHE);
          // Clear any old pending shares
          const existingKeys = await cache.keys();
          await Promise.all(existingKeys.map((req) => cache.delete(req)));

          const metaList = [];
          let idx = 0;
          for (const file of files) {
            if (file && typeof file.arrayBuffer === "function" && file.size > 0) {
              const key = `/_shared_blob_${idx}_${encodeURIComponent(file.name || "document.pdf")}`;
              const headers = new Headers({
                "Content-Type": file.type || "application/octet-stream",
                "X-File-Name": encodeURIComponent(file.name || `shared_${idx}.pdf`)
              });
              await cache.put(key, new Response(file, { headers }));
              metaList.push({
                key,
                name: file.name || `shared_${idx}.pdf`,
                type: file.type || "application/octet-stream",
                size: file.size
              });
              idx++;
            }
          }

          await cache.put(
            "/_shared_meta.json",
            new Response(
              JSON.stringify({ files: metaList, title, text, url: sharedUrl, ts: Date.now() }),
              { headers: { "Content-Type": "application/json" } }
            )
          );

          return Response.redirect("/?shared_incoming=1", 303);
        } catch (err) {
          return Response.redirect("/?shared_error=1", 303);
        }
      })()
    );
    return;
  }

  // 2. Network-first strategy for normal GET requests (keeps dynamic vault APIs fresh)
  if (event.request.method === "GET" && url.origin === self.location.origin) {
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/fetch-")) {
      return; // Always bypass SW cache for live API calls
    }
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    );
  }
});

// ========================================================================
// 🔔 BACKGROUND WEB PUSH & NOTIFICATION CLICK HANDLERS
// ========================================================================
self.addEventListener("push", (event) => {
  let payload = {
    title: "PrintSafe Cloud",
    body: "You have a new vault update.",
    url: "/",
    tag: "printsafe-alert",
    icon: "/static/icons/icon-192.png",
    badge: "/static/icons/icon-192.png"
  };

  if (event.data) {
    try {
      payload = { ...payload, ...event.data.json() };
    } catch (e) {
      payload.body = event.data.text();
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: payload.icon,
      badge: payload.badge,
      tag: payload.tag,
      vibrate: [180, 80, 180],
      data: { url: payload.url || "/" }
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || "/";

  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ("focus" in client) {
          client.navigate(targetUrl);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
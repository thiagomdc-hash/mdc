/* Orbita — service worker: app shell offline, API sempre pela rede,
   e envio em segundo plano das marcações feitas sem internet. */
importScripts("/outbox.js");
const CACHE = "ponto-1.7.19";  // acompanha APP_VERSION; muda a cada troca de arquivo estático
const SHELL = ["/", "/index.html", "/styles.css", "/app.js", "/dayline.js", "/dictate.js", "/tasks.js", "/meetings.js", "/routines.js", "/outbox.js", "/manifest.webmanifest",
  "/icons/icon.svg", "/icons/icon-192.png", "/icons/icon-512.png"];
// Guardados um a um: se algum faltar, o Ponto instala e funciona do mesmo jeito.
const EXTRA = ["/icons/logo.svg", "/icons/logo-small.svg", "/icons/favicon.svg", "/fonts/hanken-grotesk-latin.woff2", "/fonts/hanken-grotesk-latin-ext.woff2",
  ...["planner.css", "planner.js", "agenda.js", "api.js", "calendar.js", "dialogs.js", "dom.js", "hours.js", "plans.js", "routines.js", "ruler.js", "settings.js", "timeline.js", "weeks.js", "wheel.js", "year.js"].map((f) => `/planner/${f}`)];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all([
    c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))),
    ...EXTRA.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})),
  ])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  // stale-while-revalidate para o shell estático
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const key = url.pathname === "/" || e.request.mode === "navigate" ? "/index.html" : e.request;
    const cached = await cache.match(key);
    const network = fetch(e.request, { cache: "no-cache" }).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((list) => {
    for (const c of list) if ("focus" in c) return c.focus();
    return self.clients.openWindow("/");
  }));
});

// Background Sync: o Android dispara quando a conexão volta, mesmo com o app fechado.
self.addEventListener("sync", (e) => {
  if (e.tag !== "ponto-sync") return;
  e.waitUntil(OUTBOX.flush().then(async (data) => {
    if (!data) return;
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach((c) => c.postMessage({ type: "synced" }));
  }));  // erro (sem rede / login vencido) rejeita: o navegador tenta de novo depois
});

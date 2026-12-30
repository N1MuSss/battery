// Чтобы сайт открывался без интернета. Есть сеть: берём свежее, нет сети: последнее сохранённое.
const CACHE = "battery-1";
const SHELL = ["./", "style.css", "app.js", "bms.js", "draw.js", "history.js", "state.js", "store.js", "util.js", "demo.js", "manifest.webmanifest", "icon-192.png", "icon-512.png"];
const FONTS = ["https://fonts.googleapis.com", "https://fonts.gstatic.com"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("battery-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const remember = async (request, response) => {
  if (response.ok) (await caches.open(CACHE)).put(request, response.clone());
  return response;
};
self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  const { origin } = new URL(request.url);
  if (FONTS.includes(origin)) e.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((r) => remember(request, r))));
  else if (origin === location.origin)
    e.respondWith(
      fetch(request, { cache: "no-cache", signal: AbortSignal.timeout(4000) })
        .then((r) => remember(request, r))
        .catch(async () => (await caches.match(request, { ignoreSearch: true })) ?? Response.error()),
    );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then(([open]) => (open ? open.focus() : self.clients.openWindow("./"))));
});

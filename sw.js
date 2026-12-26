/* Открывает приложение без интернета. Данные базы сюда не попадают: их хранит само приложение. */
const CACHE = "artem-polish-1";
const SHELL = ["./", "index.html", "style.css", "app.js", "manifest.webmanifest", "icons/180.png", "icons/192.png"];

self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(caches.keys().then(all => Promise.all(all.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const own = url.origin === location.origin, font = url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  if (e.request.method !== "GET" || !(own || font)) return;
  const fresh = () => fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  });
  // Фото и шрифты не меняются: сначала из памяти. Остальное сначала из сети, чтобы обновления приходили сразу.
  if (font || url.pathname.includes("/photos/")) e.respondWith(caches.match(e.request).then(hit => hit || fresh()));
  else e.respondWith(fresh().catch(() => caches.match(e.request, { ignoreSearch: true }).then(hit => hit || caches.match("index.html"))));
});

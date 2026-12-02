// Zomoruda service worker: offline fallback + cache-first for static assets.
const CACHE = "zomoruda-v7";
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(["/home/intro-flight.webp", "/home/intro-logo.webp", OFFLINE_URL, "/icons/icon-192.png", "/placeholder.png"])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    self.registration.navigationPreload?.disable(),
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("zomoruda-") && key !== CACHE).map((key) => caches.delete(key)))),
  ]).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/admin") ||
    url.pathname.startsWith("/api") ||
    url.pathname === "/checkout" ||
    url.pathname.startsWith("/checkout/") ||
    url.pathname === "/track" ||
    url.pathname.startsWith("/track/") ||
    url.pathname.startsWith("/order/")
  ) return;

  if (request.mode === "navigate" && ["/launch", "/launch.html"].includes(url.pathname)) {
    event.respondWith(Response.redirect(new URL("/", url), 302));
    return;
  }
  if (["/home/intro-flight.webp", "/home/intro-logo.webp"].includes(url.pathname) || url.pathname === "/home/butterfly-intro.webp") {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(url.pathname)) || fetch(request)));
    return;
  }
  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }
  if (url.pathname.startsWith("/_next/static") || url.pathname.startsWith("/icons")) {
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ||
          fetch(request).then((res) => {
            const copy = res.clone();
            if (res.ok && !request.url.includes("?") && !/private|no-store/i.test(res.headers.get("cache-control") || "")) {
              event.waitUntil(caches.open(CACHE).then(async (cache) => {
                await cache.put(request, copy);
                const runtime = (await cache.keys()).filter(key => new URL(key.url).pathname.startsWith("/_next/static/"));
                await Promise.all(runtime.slice(0, Math.max(0, runtime.length - 80)).map(key => cache.delete(key)));
              }).catch(() => {}));
            }
            return res;
          }),
      ),
    );
  }
});

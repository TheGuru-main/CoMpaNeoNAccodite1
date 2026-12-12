const CACHE_NAME = "accodite-shell-v2";
const SHELL_ASSETS = ["./", "./index.html", "./style.css", "./layout.css", "./crystal_buttons.css", "./manifest.webmanifest", "./icons/brain-icon.svg"];
const BYPASS_PREFIXES = ["/api/", "/rooms", "/sandbox", "/auth", "/generate", "/grid", "/docs", "/weights", "/tools", "/uploads", "/health", "/ready"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(SHELL_ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const accept = req.headers.get("accept") || "";
  if (accept.includes("text/event-stream") || url.pathname.includes("/stream")) return;
  if (BYPASS_PREFIXES.some((p) => url.pathname.startsWith(p))) return;
  e.respondWith(fetch(req).then((res) => {
    if (res && res.status === 200 && res.type === "basic") {
      const copy = res.clone();
      caches.open(CACHE_NAME).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req)));
});

// Service worker de Finanzas: abre la app al instante y la deja funcionar sin red (solo el "esqueleto").
// Los datos (Supabase) y Enable Banking NUNCA pasan por aquí ni se guardan en caché.
const V = "finanzas-v2";
const SHELL = ["./", "index.html", "styles.css", "app.js", "mm.js", "tr.js", "config.js", "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Mismo origen: red primero (así las actualizaciones llegan solas), caché si no hay conexión.
  // callback.html y cualquier URL con parámetros (?code=…) van directas a la red.
  if (url.origin === location.origin) {
    if (url.search || url.pathname.endsWith("callback.html")) return;
    e.respondWith(
      fetch(req)
        .then((res) => { const copy = res.clone(); caches.open(V).then((c) => c.put(req, copy)); return res; })
        .catch(() => caches.match(req).then((r) => r || caches.match("index.html")))
    );
    return;
  }

  // Librerías de CDN (Chart.js, PapaParse, supabase-js): caché primero y se refresca por detrás.
  if (url.hostname === "cdn.jsdelivr.net") {
    e.respondWith(
      caches.match(req).then((hit) => {
        const net = fetch(req).then((res) => { if (res.ok) caches.open(V).then((c) => c.put(req, res.clone())); return res; }).catch(() => hit);
        return hit || net;
      })
    );
  }
  // Todo lo demás (supabase.co, enablebanking…): no se toca.
});

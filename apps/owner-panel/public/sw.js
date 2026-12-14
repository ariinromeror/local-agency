// Service worker del panel:
//  1) recibe avisos de pedidos (Web Push);
//  2) guarda en el móvil las páginas del panel y sus archivos (/_astro/*) para abrirlas al instante
//     y sin red. NUNCA toca peticiones a otro origen (owner-api, Supabase, fotos): los datos siempre
//     vienen frescos o de `read-cache.ts`, que los guarda por cuenta.
// Una versión nueva del panel llega sola: las páginas se renuevan por detrás en cada visita, los
// archivos /_astro/ llevan el hash en el nombre y `sw.js` se sirve con `no-cache`.
/* global self */
// Clásico (sin módulos). Siempre muestra un aviso: iPhone retira el permiso si un push no muestra nada.

self.addEventListener("install", () => {
  self.skipWaiting();
});

/** Súbelo si cambia la forma de guardar: al activar, se borran las cachés de otra versión. */
const PAGES_CACHE = "panel-pages-v1";

self.addEventListener("activate", (event) => {
  event.waitUntil(
    self.caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n !== PAGES_CACHE)
            .map((n) => self.caches.delete(n)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** Tope de archivos /_astro/ guardados: cada versión nueva trae otros nombres y los viejos no se usan más. */
const MAX_ASSETS = 150;

/** Si hay más archivos /_astro/ que el tope, borra los más antiguos (la caché los lista por orden de entrada). */
function trimAssets(cache) {
  return cache.keys().then((requests) => {
    const assets = requests.filter(
      (r) => new URL(r.url).pathname.indexOf("/_astro/") === 0,
    );
    return Promise.all(
      assets
        .slice(0, Math.max(0, assets.length - MAX_ASSETS))
        .map((r) => cache.delete(r)),
    );
  });
}

/** Solo guarda lo que salió bien y sin reenvío (una página con reenvío no se puede servir de la caché). */
function remember(request, response) {
  if (!response || !response.ok || response.redirected)
    return Promise.resolve();
  return self.caches
    .open(PAGES_CACHE)
    .then((cache) =>
      cache.put(request, response.clone()).then(() => trimAssets(cache)),
    )
    .catch(() => {});
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_astro/")) {
    // Archivos con hash en el nombre: nunca cambian, la caché va primero.
    event.respondWith(
      self.caches.open(PAGES_CACHE).then((cache) =>
        cache.match(request).then(
          (hit) =>
            hit ||
            self.fetch(request).then((res) => {
              event.waitUntil(remember(request, res));
              return res;
            }),
        ),
      ),
    );
    return;
  }

  if (request.mode === "navigate") {
    // Páginas: sale lo guardado al instante y se renueva por detrás para la próxima visita.
    event.respondWith(
      self.caches.open(PAGES_CACHE).then((cache) =>
        cache.match(request).then((hit) => {
          const network = self.fetch(request).then((res) => {
            event.waitUntil(remember(request, res));
            return res;
          });
          if (!hit) return network;
          network.catch(() => {});
          return hit;
        }),
      ),
    );
  }
});

/** Solo direcciones del propio panel (empiezan por una sola «/»). */
function safeUrl(value) {
  return typeof value === "string" &&
    value.startsWith("/") &&
    !value.startsWith("//")
    ? value
    : "/pedidos";
}

/**
 * El número del ícono. Si el aviso trae el conteo de pedidos nuevos (lo cuenta el servidor), se usa
 * ese: en iPhone `getNotifications()` no es fiable (puede venir vacía justo tras mostrar el aviso).
 * Sin conteo, se cuentan los avisos visibles. `clearWhenEmpty` solo al tocar un aviso: tras un
 * push ya hay uno mostrado, así que una lista vacía nunca debe borrar el número.
 * Donde no existe `setAppBadge`, no hace nada.
 */
async function syncBadge(count, clearWhenEmpty) {
  const nav = self.navigator;
  if (!nav || typeof nav.setAppBadge !== "function") return;
  try {
    if (Number.isInteger(count) && count > 0) {
      await nav.setAppBadge(count);
      return;
    }
    const shown = await self.registration.getNotifications();
    if (shown.length > 0) await nav.setAppBadge(shown.length);
    else if (clearWhenEmpty && typeof nav.clearAppBadge === "function") {
      await nav.clearAppBadge();
    }
  } catch {
    /* el número es un extra: nunca debe romper el aviso */
  }
}

/** Lo que viene en el aviso, o `null` si no es JSON o no trae datos. */
function readData(event) {
  try {
    return event.data ? event.data.json() : null;
  } catch {
    return null;
  }
}

self.addEventListener("push", (event) => {
  const data = readData(event);
  const title =
    data && typeof data.title === "string" && data.title !== ""
      ? data.title
      : "Nuevo pedido";
  const body = data && typeof data.body === "string" ? data.body : "";
  const code = data && typeof data.code === "string" ? data.code : "";
  event.waitUntil(
    self.registration
      .showNotification(title, {
        body,
        tag: code ? "pedido-" + code : "pedido",
        icon: "/icon-192.png",
        data: { url: safeUrl(data && data.url) },
      })
      .then(() => syncBadge(data && data.count, false)),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        const open = windows.find(
          (w) => new URL(w.url).origin === self.location.origin,
        );
        if (open) {
          return open
            .navigate(new URL(path, self.location.origin).href)
            .then((w) => (w || open).focus());
        }
        return self.clients.openWindow(path);
      })
      .then(() => syncBadge(undefined, true)),
  );
});

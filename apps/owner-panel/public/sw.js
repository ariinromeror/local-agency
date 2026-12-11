// Service worker del panel: solo recibe avisos de pedidos (Web Push). No guarda nada en caché ni
// maneja `fetch`: el panel sigue funcionando igual que sin él.
/* global self */
// Clásico (sin módulos). Siempre muestra un aviso: iPhone retira el permiso si un push no muestra nada.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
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

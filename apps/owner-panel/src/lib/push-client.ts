import { ownerFetch } from "./api";

/** Piezas del navegador para los avisos al celular: service worker, suscripción y número del ícono. */

type ServiceWorkerHost = {
  serviceWorker?: {
    register: (
      url: string,
      options?: { scope: string },
    ) => Promise<ServiceWorkerRegistration>;
  };
};

/**
 * Registra `sw.js` (solo recibe avisos; no guarda nada en caché). Si el navegador no soporta service
 * workers o el registro falla, da `null` y el panel sigue igual: los avisos son un extra.
 */
export async function registerServiceWorker(
  nav: ServiceWorkerHost = navigator,
): Promise<ServiceWorkerRegistration | null> {
  if (!nav.serviceWorker) return null;
  try {
    return await nav.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    return null;
  }
}

/** La clave pública VAPID viene en base64url; `subscribe` la quiere en bytes. */
export function urlBase64ToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Solo informativa (la clasificación del servidor no depende de ella). Android antes que Linux. */
export function platformOf(
  userAgent: string,
): "ios" | "android" | "escritorio" | "otra" {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Android/.test(userAgent)) return "android";
  if (/Windows|Macintosh|Linux|CrOS/.test(userAgent)) return "escritorio";
  return "otra";
}

type PushSubscriptionLike = {
  toJSON: () => unknown;
  unsubscribe: () => Promise<boolean>;
  endpoint: string;
};
type PushRegistrationLike = {
  pushManager: {
    subscribe: (options: {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    }) => Promise<PushSubscriptionLike>;
    getSubscription: () => Promise<PushSubscriptionLike | null>;
  };
};

/** Lo que las dos acciones necesitan del navegador y de la red; se puede cambiar en las pruebas. */
export type AlertsEnv = {
  fetchApi: <T>(path: string, init?: RequestInit) => Promise<T>;
  requestPermission: () => Promise<NotificationPermission>;
  getRegistration: () => Promise<PushRegistrationLike | null>;
  userAgent: string;
};

function defaultEnv(): AlertsEnv {
  return {
    fetchApi: (path, init) => ownerFetch(path, init),
    requestPermission: () => Notification.requestPermission(),
    getRegistration: async () =>
      ((await navigator.serviceWorker?.getRegistration()) ??
        null) as unknown as PushRegistrationLike | null,
    userAgent: navigator.userAgent,
  };
}

/**
 * Activa los avisos en este aparato: pide permiso (debe venir de un toque del dueño), se suscribe con
 * la clave del servidor y guarda el aparato. Si el permiso no se da, no hace nada (la tarjeta lo ve).
 */
export async function enableAlerts(
  env: AlertsEnv = defaultEnv(),
): Promise<void> {
  if ((await env.requestPermission()) !== "granted") return;
  const { publicKey } = await env.fetchApi<{ publicKey: string }>(
    "/push/config",
  );
  const registration = await env.getRegistration();
  if (!registration) throw new Error("service_worker_missing");
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToBytes(publicKey),
  });
  await env.fetchApi("/push/subscribe", {
    method: "POST",
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      platform: platformOf(env.userAgent),
    }),
  });
}

/** Da de baja este aparato (servidor y navegador). Lo que falle no se reporta: es un cierre. */
export async function disableAlerts(
  env: AlertsEnv = defaultEnv(),
): Promise<void> {
  try {
    const registration = await env.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;
    try {
      await env.fetchApi("/push/subscribe", {
        method: "DELETE",
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
    } catch {
      /* sin red: igual se da de baja en este aparato */
    }
    await subscription.unsubscribe();
  } catch {
    /* nada que dar de baja */
  }
}

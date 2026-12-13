import { apiErrorText, OwnerApiError, ownerFetch } from "./api";
import { disableAlerts, registerServiceWorker } from "./push-client";
import { cachedGet } from "./read-cache";
import { requireSession, signOut } from "./session";

export type Me = {
  email: string;
  tenant: {
    name: string;
    slug: string;
    currency: string;
    /** Zona horaria del negocio (IANA); null si el servidor no la sabe. */
    timezone: string | null;
    /** Rubro del negocio (p. ej. "restaurante"); null si no lo tiene. */
    vertical: string | null;
    /** Dirección pública de la tienda (`https://<código>.mimbri.com` o `https://<proyecto>.pages.dev`); null si aún no está publicada. */
    storeUrl: string | null;
  };
  readOnly: boolean;
};

/** Zona con la que se cuentan los días: la del negocio, no la del celular (salvo que falte). */
export function businessZone(me: Me): string {
  return me.tenant.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

let pendingMe: Promise<Me> | null = null;
let lastMe: { me: Me; fresh: boolean } | null = null;
const meListeners = new Set<(me: Me, fresh: boolean) => void>();

/**
 * `GET /me`. Sin `fresh`, el marco y la pantalla comparten la misma petición;
 * con `fresh` se vuelve a preguntar (p. ej. por si el plan pasó a solo lectura).
 * Lo último que se vio queda guardado en el móvil (ver `loadMeCached`).
 */
export function loadMe(fresh = false): Promise<Me> {
  if (fresh || !pendingMe) {
    const request = new Promise<Me>((resolve, reject) => {
      let seen: Me | null = null;
      cachedGet<Me>(
        "/me",
        (me, isFresh) => {
          seen = me;
          lastMe = { me, fresh: isFresh };
          for (const listener of meListeners) listener(me, isFresh);
          if (isFresh) resolve(me);
        },
        undefined,
        { ignoreStored: fresh },
      )
        // Sin red pero con lo guardado: la pantalla sigue con lo que había.
        .then(() => {
          if (seen) resolve(seen);
        })
        .catch(reject);
    });
    pendingMe = request;
    // Si falla, la siguiente llamada lo intenta de nuevo.
    request.catch(() => {
      if (pendingMe === request) pendingMe = null;
    });
  }
  return pendingMe;
}

/**
 * Como `loadMe`, pero `onMe` se llama también con lo guardado (fresh = false) en cuanto se tiene,
 * y otra vez con lo nuevo. Devuelve lo nuevo.
 */
export function loadMeCached(
  onMe: (me: Me, fresh: boolean) => void,
  fresh = false,
): Promise<Me> {
  const request = loadMe(fresh);
  if (lastMe && !fresh) onMe(lastMe.me, lastMe.fresh);
  meListeners.add(onMe);
  const done = () => meListeners.delete(onMe);
  request.then(done, done);
  return request;
}

/**
 * `/me` lo antes posible: con lo guardado en el móvil si lo hay (sin esperar a la red), si no con lo nuevo.
 * Para pantallas que necesitan la zona horaria del negocio antes de pedir sus datos.
 * `onFresh` se llama cuando llega lo nuevo (por si el plan pasó a solo lectura).
 */
export function quickMe(
  showing: boolean,
  onFresh: (me: Me) => void,
): Promise<Me> {
  return new Promise<Me>((resolve, reject) => {
    let first = true;
    loadMeCached((me, fresh) => {
      if (first) {
        first = false;
        resolve(me);
      } else if (fresh) onFresh(me);
    }, showing).then(
      (me) => {
        if (first) {
          first = false;
          resolve(me);
        }
      },
      (err) => {
        if (first) reject(err);
      },
    );
  });
}

/** Pone un mensaje en la caja de error del marco (arriba de la pantalla). */
export function showShellError(text: string): void {
  const box = document.getElementById("shell-error");
  if (!box) return;
  box.textContent = text;
  box.hidden = false;
}

/** Pone el nombre de la tienda y enseña/esconde el menú según el rubro. */
function applyMe(me: Me): void {
  for (const node of document.querySelectorAll("[data-store-name]")) {
    node.textContent = me.tenant.name;
  }
  // Secciones de un solo rubro (p. ej. el menú del restaurante): salen escondidas y se muestran solo a ese rubro.
  for (const node of document.querySelectorAll<HTMLElement>(
    "[data-only-vertical]",
  )) {
    node.hidden = node.dataset["onlyVertical"] !== me.tenant.vertical;
  }
  // Secciones que ese rubro no usa (su menú es el de arriba): se esconden.
  for (const node of document.querySelectorAll<HTMLElement>(
    "[data-hide-vertical]",
  )) {
    node.hidden = node.dataset["hideVertical"] === me.tenant.vertical;
  }
}

/** Marco de las pantallas con sesión: pide la sesión, pone el nombre de la tienda y activa «Salir». */
export async function initShell(): Promise<void> {
  // El service worker es un extra (avisos de pedidos): no se espera ni puede romper la pantalla.
  void registerServiceWorker();
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-signout]",
  )) {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        // Este aparato deja de recibir avisos de este negocio (con tope de 2 s: no retiene la salida).
        await Promise.race([
          disableAlerts(),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
        await signOut();
      } finally {
        location.replace("/entrar");
      }
    });
  }

  try {
    await requireSession();
    // El nombre y el menú salen al momento con lo guardado y se corrigen cuando llega lo nuevo.
    await loadMeCached((me) => applyMe(me));
  } catch (err) {
    const code = err instanceof OwnerApiError ? err.code : "request_failed";
    if (code === "unauthorized") return; // ya se está yendo a /entrar
    for (const node of document.querySelectorAll("[data-store-name]")) {
      node.textContent = "Mi panel";
    }
    showShellError(apiErrorText(code));
  }
}

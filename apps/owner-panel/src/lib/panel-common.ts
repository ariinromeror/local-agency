import { apiErrorText, OwnerApiError } from "./api";
import { cachedGet } from "./read-cache";
import { loadMeCached, showShellError, type Me } from "./shell";

/** Piezas comunes de Inicio y Pedidos: errores, bandas de estado, recarga automática, DOM. */

/** Número para mostrar: si el servidor avisa que hay más (`more`), «50+». */
export function countText(count: number, more: boolean): string {
  return more ? `${count}+` : String(count);
}

export type Failure =
  | { kind: "offline" }
  | { kind: "unauthorized" }
  | { kind: "readonly" }
  | { kind: "blocked"; text: string }
  | { kind: "error"; text: string };

/** Traduce un error de `owner-api` a lo que la pantalla debe hacer. */
export function classifyError(err: unknown): Failure {
  const code = err instanceof OwnerApiError ? err.code : "request_failed";
  if (code === "offline") return { kind: "offline" };
  if (code === "unauthorized") return { kind: "unauthorized" };
  if (code === "tenant_read_only") return { kind: "readonly" };
  if (code === "account_not_linked" || code === "account_multiple_tenants") {
    return { kind: "blocked", text: apiErrorText(code) };
  }
  return { kind: "error", text: apiErrorText(code) };
}

/** Estado de la pantalla que dependen de los fallos de la API. */
export type Flags = { offline: boolean; readOnly: boolean; blocked: boolean };

/**
 * Aplica un fallo a la pantalla (carga o acción por igual): enciende la bandera que toca y,
 * si la cuenta ya no está ligada, pone solo su mensaje en la caja del marco.
 * Devuelve `clearData: true` cuando la pantalla debe vaciar sus datos.
 */
export function applyFailure(
  failure: Failure,
  flags: Flags,
  bands: Bands,
  showShell: (text: string) => void = showShellError,
): { clearData: boolean } {
  switch (failure.kind) {
    case "offline":
      flags.offline = true;
      break;
    case "readonly":
      flags.readOnly = true;
      break;
    case "blocked":
      flags.blocked = true;
      showShell(failure.text);
      bands.setError(null);
      return { clearData: true };
    case "error":
      bands.setError(failure.text);
      break;
    case "unauthorized":
      break; // ya se está yendo a /entrar
  }
  return { clearData: false };
}

export function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Falta #${id}`);
  return node as T;
}

/** Crea un elemento con su texto puesto con `textContent` (nunca con HTML). */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export type Bands = {
  setOffline(offline: boolean): void;
  setReadOnly(readOnly: boolean): void;
  setError(text: string | null): void;
};

/** Bandas de `StatusBands.astro`: sin conexión, solo lectura y error con «Reintentar». */
export function initBands(onRetry: () => void): Bands {
  const offline = byId("band-offline");
  const readOnly = byId("band-readonly");
  const error = byId("band-error");
  const errorText = byId("band-error-text");
  readOnly.textContent = apiErrorText("tenant_read_only");
  byId("band-retry").addEventListener("click", onRetry);
  return {
    setOffline: (on) => {
      offline.hidden = !on;
    },
    setReadOnly: (on) => {
      readOnly.hidden = !on;
    },
    setError: (text) => {
      errorText.textContent = text ?? "";
      error.hidden = text === null;
    },
  };
}

/** Carga otra vez cada 30 s con la pantalla a la vista, y al volver a verla o recuperar la red. */
export function startAutoRefresh(load: () => void, everyMs = 30_000): void {
  window.setInterval(() => {
    if (document.visibilityState === "visible") load();
  }, everyMs);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") load();
  });
  window.addEventListener("online", load);
}

/** Piezas que `loadScreen` usa; se pueden cambiar en las pruebas. */
export type ScreenDeps = {
  loadMe: (
    onMe: (me: Me, fresh: boolean) => void,
    fresh: boolean,
  ) => Promise<Me>;
  get: <T>(
    path: string,
    onData: (data: T, fresh: boolean) => void,
    ignoreStored: boolean,
  ) => Promise<void>;
};

const screenDeps: ScreenDeps = {
  loadMe: loadMeCached,
  get: (path, onData, ignoreStored) =>
    cachedGet(path, onData, undefined, { ignoreStored }),
};

/**
 * Carga una pantalla: pide `/me` y todos los `paths` a la vez (no uno detrás de otro).
 * Con lo guardado en el móvil, `onData` se llama al momento con `fresh = false` y otra vez con lo nuevo.
 * `onData` solo se llama cuando ya hay algo de `/me` y de cada `path`.
 * Devuelve `true` si todo llegó fresco; `false` si falló la red y se quedó con lo guardado.
 * `showing`: la pantalla ya muestra datos (recarga tras guardar o cada 30 s): no se enseña lo guardado
 * (puede estar viejo) y se vuelve a preguntar `/me` (por si el plan pasó a solo lectura).
 */
export async function loadScreen<T extends unknown[]>(
  paths: string[],
  onData: (me: Me, data: T, fresh: boolean) => void,
  showing = false,
  deps: ScreenDeps = screenDeps,
): Promise<boolean> {
  let me: { value: Me; fresh: boolean } | null = null;
  const data: ({ value: unknown; fresh: boolean } | undefined)[] = paths.map(
    () => undefined,
  );
  const deliver = (): void => {
    if (!me || data.some((d) => d === undefined)) return;
    const all = me.fresh && data.every((d) => d?.fresh);
    onData(me.value, data.map((d) => d?.value) as T, all);
  };
  await Promise.all([
    deps
      .loadMe((value, fresh) => {
        me = { value, fresh };
        deliver();
      }, showing)
      .then(() => undefined),
    ...paths.map((path, i) =>
      deps.get<unknown>(
        path,
        (value, fresh) => {
          data[i] = { value, fresh };
          deliver();
        },
        showing,
      ),
    ),
  ]);
  return (
    (me as { fresh: boolean } | null)?.fresh === true &&
    data.every((d) => d?.fresh)
  );
}

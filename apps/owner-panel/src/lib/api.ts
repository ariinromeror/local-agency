import { getAccessToken, signOut } from "./session";

/** Error que `owner-api` contesta a propósito: un `code` estable y el estado HTTP. */
export class OwnerApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    /** Texto en español que el servidor manda a propósito (p. ej. ingredient_in_use). */
    readonly serverMessage?: string,
  ) {
    super(code);
    this.name = "OwnerApiError";
  }
}

/** Piezas que `ownerFetch` usa; se pueden cambiar en las pruebas. */
export type OwnerFetchDeps = {
  baseUrl: string;
  fetchImpl: typeof fetch;
  getToken: () => Promise<string | null>;
  signOut: () => Promise<void>;
  redirect: (path: string) => void;
};

function defaultDeps(): OwnerFetchDeps {
  return {
    baseUrl: import.meta.env.PUBLIC_OWNER_API_URL,
    fetchImpl: (input, init) => fetch(input, init),
    getToken: getAccessToken,
    signOut,
    redirect: (path) => location.replace(path),
  };
}

async function leaveToLogin(deps: OwnerFetchDeps): Promise<never> {
  try {
    await deps.signOut();
  } catch {
    // Si no se pudo cerrar la sesión, igual se manda a entrar de nuevo.
  }
  deps.redirect("/entrar");
  throw new OwnerApiError("unauthorized", 401);
}

/**
 * Llama a `owner-api` con el token de la sesión y devuelve el JSON.
 * - Sin sesión o con 401: cierra la sesión y manda a /entrar.
 * - Sin red: `OwnerApiError("offline", 0)`.
 * - Otro error: `OwnerApiError(<código del cuerpo>, <estado>)`.
 */
export async function ownerFetch<T>(
  path: string,
  init?: RequestInit,
  deps: OwnerFetchDeps = defaultDeps(),
): Promise<T> {
  const token = await deps.getToken();
  if (!token) return leaveToLogin(deps);

  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);
  if (init?.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let res: Response;
  try {
    res = await deps.fetchImpl(`${deps.baseUrl}${path}`, { ...init, headers });
  } catch {
    throw new OwnerApiError("offline", 0);
  }

  if (res.status === 401) return leaveToLogin(deps);
  if (!res.ok) {
    let code = "request_failed";
    let message: string | undefined;
    try {
      const body = (await res.json()) as { error?: unknown; message?: unknown };
      if (typeof body.error === "string" && body.error) code = body.error;
      if (typeof body.message === "string" && body.message) {
        message = body.message;
      }
    } catch {
      // Cuerpo que no es JSON: se queda request_failed.
    }
    throw new OwnerApiError(code, res.status, message);
  }
  return (await res.json()) as T;
}

const API_ERROR_TEXT = new Map<string, string>([
  [
    "account_not_linked",
    "Tu cuenta aún no está ligada a un negocio. Escribe a la agencia.",
  ],
  [
    "account_multiple_tenants",
    "Tu correo está ligado a más de un negocio. Escribe a la agencia.",
  ],
  [
    "tenant_read_only",
    "Tu panel está en solo lectura: el plan está vencido o en pausa. Escribe a la agencia para reactivarlo.",
  ],
  ["order_not_found", "No encontramos ese pedido. Actualiza la lista."],
  ["rate_limited", "Demasiadas acciones seguidas. Espera un minuto."],
  ["offline", "Sin conexión. Revisa tu internet."],
  [
    "sku_in_use",
    "Ya tienes un producto con ese código. Déjalo vacío para que se genere solo.",
  ],
  [
    "catalog_changed",
    "Este producto cambió desde que lo abriste. Ciérralo y ábrelo de nuevo.",
  ],
  ["product_not_found", "Ese producto ya no existe. Actualiza la lista."],
  ["photo_too_large", "La foto es muy pesada. Prueba con otra."],
  [
    "publish_in_progress",
    "Ya hay una publicación en marcha. Espera unos minutos.",
  ],
  [
    "publish_failed",
    "No pudimos publicar ahora. Vuelve a intentarlo en un momento.",
  ],
  [
    "invalid_range",
    "Revisa las fechas: “Desde” debe ser antes de “Hasta” y el rango no puede pasar de 1 año.",
  ],
  ["invalid_day", "Revisa la fecha: ese día no existe."],
  [
    "invalid_subscription",
    "Este navegador no pudo activar los avisos. Prueba con Chrome o Safari actualizado.",
  ],
  ["name_in_use", "Ya tienes uno con ese nombre. Usa otro."],
  ["ingredient_not_found", "Ese ingrediente ya no existe. Actualiza la lista."],
  ["dish_not_found", "Ese plato ya no existe. Actualiza la lista."],
  ["sale_not_found", "Esa venta ya no existe. Actualiza la lista."],
  ["expense_not_found", "Ese gasto ya no existe. Actualiza la lista."],
  ["invalid_month", "Ese mes no es válido. Elige otro."],
  [
    "invalid_kitchen",
    "Revisa los datos: nombre, precio y cantidades deben ser válidos.",
  ],
  [
    "push_unavailable",
    "Los avisos todavía no están listos. Vuelve a intentarlo más tarde.",
  ],
]);

/** Texto en español para un código de error de `owner-api` (o `offline`). */
export function apiErrorText(code: string): string {
  return (
    API_ERROR_TEXT.get(code) ??
    "Algo falló de nuestro lado. Vuelve a intentarlo en un momento."
  );
}

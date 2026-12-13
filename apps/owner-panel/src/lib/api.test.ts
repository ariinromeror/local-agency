import { describe, expect, it, vi, type Mock } from "vitest";
import {
  apiErrorText,
  OwnerApiError,
  ownerFetch,
  type OwnerFetchDeps,
} from "./api";

function makeDeps(
  fetchImpl: typeof fetch,
  token: string | null = "tok-demo",
): OwnerFetchDeps & {
  signOut: Mock<() => Promise<void>>;
  redirect: Mock<(path: string) => void>;
} {
  return {
    baseUrl: "https://api.example.test",
    fetchImpl,
    getToken: vi.fn(async () => token),
    signOut: vi.fn<() => Promise<void>>(async () => {}),
    redirect: vi.fn<(path: string) => void>(),
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("ownerFetch", () => {
  it("pone el token y devuelve el JSON", async () => {
    const fetchImpl = vi.fn(
      async (_u: string | URL | Request, _i?: RequestInit) =>
        jsonResponse(200, { email: "ana@gmail.com" }),
    );
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    const data = await ownerFetch<{ email: string }>("/me", undefined, deps);
    expect(data).toEqual({ email: "ana@gmail.com" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example.test/me");
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer tok-demo",
    );
    expect(deps.signOut).not.toHaveBeenCalled();
  });

  it("con 401 cierra la sesión y va a /entrar", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(401, { error: "unauthorized" }),
    );
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    await expect(ownerFetch("/me", undefined, deps)).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
    });
    expect(deps.signOut).toHaveBeenCalledTimes(1);
    expect(deps.redirect).toHaveBeenCalledWith("/entrar");
  });

  it("sin sesión (sin token) va a /entrar sin llamar a la red", async () => {
    const fetchImpl = vi.fn();
    const deps = makeDeps(fetchImpl as unknown as typeof fetch, null);
    await expect(ownerFetch("/me", undefined, deps)).rejects.toMatchObject({
      code: "unauthorized",
      status: 401,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(deps.redirect).toHaveBeenCalledWith("/entrar");
  });

  it("guarda el «message» en español que manda la API (ingredient_in_use)", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(409, {
        error: "ingredient_in_use",
        message: "No se puede borrar: se usa en Pan.",
      }),
    );
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    await expect(
      ownerFetch("/kitchen/ingredients/x", { method: "DELETE" }, deps),
    ).rejects.toMatchObject({
      code: "ingredient_in_use",
      status: 409,
      serverMessage: "No se puede borrar: se usa en Pan.",
    });
  });

  it("lanza el código que contesta la API", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(403, { error: "tenant_read_only" }),
    );
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    const err = await ownerFetch("/orders", { method: "POST" }, deps).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(OwnerApiError);
    expect(err).toMatchObject({ code: "tenant_read_only", status: 403 });
    expect(deps.signOut).not.toHaveBeenCalled();
  });

  it("sin red lanza offline con estado 0", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    await expect(ownerFetch("/me", undefined, deps)).rejects.toMatchObject({
      code: "offline",
      status: 0,
    });
  });

  it("si el cuerpo del error no es JSON usa request_failed", async () => {
    const fetchImpl = vi.fn(async () => new Response("boom", { status: 502 }));
    const deps = makeDeps(fetchImpl as unknown as typeof fetch);
    await expect(ownerFetch("/me", undefined, deps)).rejects.toMatchObject({
      code: "request_failed",
      status: 502,
    });
  });
});

describe("apiErrorText", () => {
  it.each([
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
    ["name_in_use", "Ya tienes uno con ese nombre. Usa otro."],
    [
      "ingredient_not_found",
      "Ese ingrediente ya no existe. Actualiza la lista.",
    ],
    ["dish_not_found", "Ese plato ya no existe. Actualiza la lista."],
    ["expense_not_found", "Ese gasto ya no existe. Actualiza la lista."],
    ["invalid_month", "Ese mes no es válido. Elige otro."],
    [
      "invalid_kitchen",
      "Revisa los datos: nombre, precio y cantidades deben ser válidos.",
    ],
    [
      "service_unavailable",
      "Algo falló de nuestro lado. Vuelve a intentarlo en un momento.",
    ],
  ])("%s", (code, text) => {
    expect(apiErrorText(code)).toBe(text);
  });
});

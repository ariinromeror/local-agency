import { describe, expect, it } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";
import { getSettings, parseSettingsInput, saveSettings } from "./settings.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
  MEDIA_PUBLIC_BASE: "https://media.mimbri.com",
};
const T = "11111111-1111-4111-8111-111111111111";
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Aurora",
  tenantSlug: "aurora",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
const valid = {
  nombre_negocio: " Aurora ",
  mensaje_bienvenida: "Moda con calma",
  horarios: "Lun-Vie: 9-18",
  direccion: "Calle 1",
  whatsapp: "+593 99-123 4567",
  texto_pago: " Efectivo o transferencia ",
};

describe("parseSettingsInput", () => {
  it("limpia espacios y deja el WhatsApp solo con dígitos", () => {
    expect(parseSettingsInput(valid)).toEqual({
      nombre_negocio: "",
      mensaje_bienvenida: "Moda con calma",
      horarios: "Lun-Vie: 9-18",
      direccion: "Calle 1",
      whatsapp: "593991234567",
      texto_pago: "Efectivo o transferencia",
      portada_url: "",
    });
  });

  it("ignora claves de más (tenant_id…) y acepta campos vacíos", () => {
    const out = parseSettingsInput({
      nombre_negocio: "A",
      tenant_id: "otro",
    });
    expect(out).toEqual({
      nombre_negocio: "",
      mensaje_bienvenida: "",
      horarios: "",
      direccion: "",
      whatsapp: "",
      texto_pago: "",
      portada_url: "",
    });
  });

  it("ya no valida el nombre (no se guarda: sale de tenants.name)", () => {
    expect(() =>
      parseSettingsInput({ ...valid, nombre_negocio: "" }),
    ).not.toThrow();
    expect(parseSettingsInput({ ...valid, nombre_negocio: "Otro" })).toEqual(
      expect.objectContaining({ nombre_negocio: "" }),
    );
  });

  it("rechaza un WhatsApp que no es un número", () => {
    expect(() => parseSettingsInput({ ...valid, whatsapp: "12" })).toThrow(
      expect.objectContaining({ code: "invalid_settings", field: "whatsapp" }),
    );
    expect(() => parseSettingsInput({ ...valid, whatsapp: "abc" })).toThrow(
      ApiError,
    );
  });

  it("rechaza textos demasiado largos y cuerpos que no son objeto", () => {
    expect(() =>
      parseSettingsInput({ ...valid, mensaje_bienvenida: "x".repeat(201) }),
    ).toThrow(expect.objectContaining({ field: "tagline" }));
    expect(() =>
      parseSettingsInput({ ...valid, texto_pago: "x".repeat(201) }),
    ).toThrow(
      expect.objectContaining({ code: "invalid_settings", field: "payment" }),
    );
    expect(() => parseSettingsInput({ ...valid, texto_pago: 5 })).toThrow(
      expect.objectContaining({ code: "invalid_body" }),
    );
    expect(
      parseSettingsInput({ ...valid, texto_pago: "x".repeat(200) }),
    ).toEqual(expect.objectContaining({ texto_pago: "x".repeat(200) }));
    expect(() => parseSettingsInput(null)).toThrow(
      expect.objectContaining({ code: "invalid_body" }),
    );
    expect(() => parseSettingsInput({ ...valid, horarios: 5 })).toThrow(
      expect.objectContaining({ code: "invalid_body" }),
    );
  });
});

describe("getSettings", () => {
  it("lee los ajustes del negocio de la sesión", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          store_settings: {
            nombre_negocio: "Viejo",
            texto_pago: "Efectivo",
          },
        },
      ]),
    );
    const out = await getSettings(env, ctx, fetchImpl);
    expect(out).toEqual({
      nombre_negocio: "Aurora",
      mensaje_bienvenida: "",
      horarios: "",
      direccion: "",
      whatsapp: "",
      texto_pago: "Efectivo",
      portada_url: "",
    });
    expect(calls[0]!.url).toContain(`/rest/v1/tenants?id=eq.${T}`);
  });

  it("el nombre sale siempre de tenants.name, aunque el jsonb diga otro", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ store_settings: { nombre_negocio: "Viejo" } }]),
    );
    expect((await getSettings(env, ctx, fetchImpl)).nombre_negocio).toBe(
      "Aurora",
    );
  });

  it("si aún no hay ajustes, usa el nombre del negocio", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ store_settings: {} }]),
    );
    expect((await getSettings(env, ctx, fetchImpl)).nombre_negocio).toBe(
      "Aurora",
    );
  });
});

describe("saveSettings", () => {
  it("guarda en el negocio de la sesión y devuelve lo guardado", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const out = await saveSettings(
      env,
      ctx,
      parseSettingsInput(valid),
      fetchImpl,
    );
    expect(out.whatsapp).toBe("593991234567");
    expect(out.nombre_negocio).toBe("Aurora");
    const call = calls.find((c) => c.init?.method === "PATCH")!;
    expect(call.init?.method).toBe("PATCH");
    expect(call.url).toContain(`id=eq.${T}`);
    const sent = JSON.parse(String(call.init?.body)) as {
      store_settings: Record<string, unknown>;
    };
    expect(sent.store_settings).not.toHaveProperty("nombre_negocio");
    expect(sent.store_settings).toEqual({
      mensaje_bienvenida: "Moda con calma",
      horarios: "Lun-Vie: 9-18",
      direccion: "Calle 1",
      whatsapp: "593991234567",
      texto_pago: "Efectivo o transferencia",
      portada_url: "",
    });
  });

  it("en solo lectura no toca la base", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    await expect(
      saveSettings(
        env,
        { ...ctx, readOnly: true },
        parseSettingsInput(valid),
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: "tenant_read_only", status: 403 });
    expect(calls).toHaveLength(0);
  });

  it("si la base falla contesta 503", async () => {
    const { fetchImpl } = fakeFetch(() => new Response("x", { status: 500 }));
    await expect(
      saveSettings(env, ctx, parseSettingsInput(valid), fetchImpl),
    ).rejects.toMatchObject({ status: 503 });
  });
});

const BASE = `${env.SUPABASE_URL}/storage/v1/object/public/catalog-photos`;
const OWN = `${BASE}/${T}/1700000000000-abc123.webp`;
const OWN_OLD = `${BASE}/${T}/1600000000000-old999.webp`;

describe("portada_url", () => {
  it("vacía por defecto y se recorta el espacio", () => {
    expect(parseSettingsInput({ ...valid }).portada_url).toBe("");
    expect(
      parseSettingsInput({ ...valid, portada_url: ` ${OWN} ` }).portada_url,
    ).toBe(OWN);
  });

  it("rechaza una portada de más de 500 caracteres o que no es texto", () => {
    expect(() =>
      parseSettingsInput({ ...valid, portada_url: "x".repeat(501) }),
    ).toThrow(
      expect.objectContaining({ code: "invalid_settings", field: "cover" }),
    );
    expect(() => parseSettingsInput({ ...valid, portada_url: 5 })).toThrow(
      expect.objectContaining({ code: "invalid_body" }),
    );
  });

  it("getSettings devuelve la portada guardada", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ store_settings: { portada_url: OWN } }]),
    );
    expect((await getSettings(env, ctx, fetchImpl)).portada_url).toBe(OWN);
  });

  it("guarda una foto del propio bucket del negocio", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const out = await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid, portada_url: OWN }),
      fetchImpl,
    );
    expect(out.portada_url).toBe(OWN);
    expect(calls.some((c) => c.init?.method === "PATCH")).toBe(true);
  });

  it("guarda una portada de R2 del propio negocio", async () => {
    const r2 = `https://media.mimbri.com/${T}/1700000000000-abc123-800.webp`;
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const out = await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid, portada_url: r2 }),
      fetchImpl,
    );
    expect(out.portada_url).toBe(r2);
    expect(calls.some((c) => c.init?.method === "PATCH")).toBe(true);
  });

  it.each([
    [
      "R2 de otro negocio",
      `https://media.mimbri.com/22222222-2222-4222-8222-222222222222/1-a-800.webp`,
    ],
    ["R2 con parámetros", `https://media.mimbri.com/${T}/1-a-800.webp?x=1`],
    ["otro negocio", `${BASE}/22222222-2222-4222-8222-222222222222/a.webp`],
    ["otra web", "https://evil.example/portada.webp"],
    ["ruta con ..", `${BASE}/${T}/../x.webp`],
  ])("rechaza una portada de %s con 400 cover y no guarda", async (_n, url) => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    await expect(
      saveSettings(
        env,
        ctx,
        parseSettingsInput({ ...valid, portada_url: url }),
        fetchImpl,
      ),
    ).rejects.toMatchObject({
      code: "invalid_settings",
      status: 400,
      field: "cover",
    });
    expect(calls.some((c) => c.init?.method === "PATCH")).toBe(false);
  });

  it("al cambiar la portada borra la vieja del bucket", async () => {
    const { fetchImpl, calls } = fakeFetch((c) => {
      if (c.url.includes("select=store_settings")) {
        return jsonResponse([{ store_settings: { portada_url: OWN_OLD } }]);
      }
      if (c.url.includes("catalog_items")) return jsonResponse([]);
      return jsonResponse([{ id: T }]);
    });
    await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid, portada_url: OWN }),
      fetchImpl,
    );
    const del = calls.find((c) => c.init?.method === "DELETE")!;
    expect(JSON.parse(String(del.init?.body))).toEqual({
      prefixes: [`${T}/1600000000000-old999.webp`],
    });
  });

  it("al quitar la portada (vacía) borra la vieja", async () => {
    const { fetchImpl, calls } = fakeFetch((c) => {
      if (c.url.includes("select=store_settings")) {
        return jsonResponse([{ store_settings: { portada_url: OWN_OLD } }]);
      }
      if (c.url.includes("catalog_items")) return jsonResponse([]);
      return jsonResponse([{ id: T }]);
    });
    const out = await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid }),
      fetchImpl,
    );
    expect(out.portada_url).toBe("");
    expect(calls.some((c) => c.init?.method === "DELETE")).toBe(true);
  });

  it("no borra nada si la portada no cambió o si un producto usa esa foto", async () => {
    const same = fakeFetch((c) =>
      c.url.includes("select=store_settings")
        ? jsonResponse([{ store_settings: { portada_url: OWN } }])
        : jsonResponse([{ id: T }]),
    );
    await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid, portada_url: OWN }),
      same.fetchImpl,
    );
    expect(same.calls.some((c) => c.init?.method === "DELETE")).toBe(false);

    const used = fakeFetch((c) => {
      if (c.url.includes("select=store_settings")) {
        return jsonResponse([{ store_settings: { portada_url: OWN_OLD } }]);
      }
      if (c.url.includes("catalog_items")) return jsonResponse([{ id: "p1" }]);
      return jsonResponse([{ id: T }]);
    });
    await saveSettings(
      env,
      ctx,
      parseSettingsInput({ ...valid, portada_url: OWN }),
      used.fetchImpl,
    );
    expect(used.calls.some((c) => c.init?.method === "DELETE")).toBe(false);
  });
});

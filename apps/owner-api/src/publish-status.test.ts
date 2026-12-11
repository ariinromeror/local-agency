import { describe, expect, it } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { getPublishStatus, publishState } from "./publish-status.js";

const NOW = Date.parse("2026-11-11T12:00:00.000Z");
const T = "11111111-1111-4111-8111-111111111111";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
};
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Aurora",
  tenantSlug: "aurora",
  currency: "COP",
  timezone: "America/Bogota",
  readOnly: false,
};

describe("publishState", () => {
  it("cambio y nunca publicado → pending", () => {
    expect(publishState("2026-11-11T11:00:00Z", null, NOW)).toEqual({
      state: "pending",
      lastPublishedAt: null,
    });
  });

  it("sin cambio y nunca publicado → unknown", () => {
    expect(publishState(null, null, NOW)).toEqual({
      state: "unknown",
      lastPublishedAt: null,
    });
  });

  it("publicado hace 2 minutos tras el cambio → publishing", () => {
    expect(
      publishState("2026-11-11T11:00:00Z", "2026-11-11T11:58:00Z", NOW),
    ).toEqual({ state: "publishing", lastPublishedAt: "2026-11-11T11:58:00Z" });
  });

  it("publicado hace 10 minutos tras el cambio → published", () => {
    expect(
      publishState("2026-11-11T11:00:00Z", "2026-11-11T11:50:00Z", NOW),
    ).toEqual({ state: "published", lastPublishedAt: "2026-11-11T11:50:00Z" });
  });

  it("cambio posterior a la publicación → pending", () => {
    expect(
      publishState("2026-11-11T11:59:00Z", "2026-11-11T11:58:00Z", NOW),
    ).toEqual({ state: "pending", lastPublishedAt: "2026-11-11T11:58:00Z" });
  });

  it("publicado y sin cambio anotado → published", () => {
    expect(publishState(null, "2026-11-10T08:00:00Z", NOW).state).toBe(
      "published",
    );
  });

  it("compara bien fechas con microsegundos y con +00:00", () => {
    expect(
      publishState(
        "2026-11-11T11:58:00.123456+00:00",
        "2026-11-11T11:58:00.123455+00:00",
        NOW,
      ).state,
    ).toBe("pending");
    expect(
      publishState(
        "2026-11-11T11:58:00.123455+00:00",
        "2026-11-11T11:58:00.123456+00:00",
        NOW,
      ).state,
    ).toBe("publishing");
  });

  it("una fecha ilegible no rompe: unknown", () => {
    expect(publishState("no-es-fecha", "tampoco", NOW).state).toBe("unknown");
  });
});

describe("getPublishStatus", () => {
  function world(row: unknown, status = 200) {
    return fakeFetch(() => jsonResponse(row, status));
  }

  it("lee solo el negocio de la sesión", async () => {
    const { fetchImpl, calls } = world([
      {
        panel_changed_at: "2026-11-11T11:00:00+00:00",
        publish_started_at: null,
      },
    ]);
    const out = await getPublishStatus(env, ctx, fetchImpl, () => NOW);
    expect(out).toEqual({ state: "pending", lastPublishedAt: null });
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("id")).toBe(`eq.${T}`);
    expect(url.searchParams.get("select")).toBe(
      "panel_changed_at,publish_started_at",
    );
  });

  it("Supabase 500 → 503 service_unavailable", async () => {
    const { fetchImpl } = world({ message: "boom" }, 500);
    await expect(
      getPublishStatus(env, ctx, fetchImpl, () => NOW),
    ).rejects.toMatchObject({ status: 503, code: "service_unavailable" });
  });

  it("sin fila → 503 service_unavailable", async () => {
    const { fetchImpl } = world([]);
    await expect(
      getPublishStatus(env, ctx, fetchImpl, () => NOW),
    ).rejects.toMatchObject({ status: 503 });
  });
});

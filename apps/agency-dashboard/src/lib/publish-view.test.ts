import { describe, expect, it } from "vitest";
import {
  badgeText,
  describePublish,
  publishErrorMessage,
  relativeTime,
  type PublishViewLike,
} from "./publish-view";

const NOW = new Date("2026-11-06T12:00:00.000Z");

function view(over: Partial<PublishViewLike> = {}): PublishViewLike {
  return {
    status: "up_to_date",
    published_at: null,
    run: null,
    ...over,
  };
}

describe("describePublish", () => {
  it("up_to_date", () => {
    expect(describePublish(view())).toMatchObject({
      tone: "ok",
      headline: "Tienda al día",
      publishLabel: "Publicar de nuevo",
      canPublish: true,
    });
  });

  it("never_published", () => {
    expect(describePublish(view({ status: "never_published" }))).toMatchObject({
      tone: "warn",
      headline: "Aún no se ha publicado desde el CRM",
      publishLabel: "Primera publicación",
      canPublish: true,
    });
  });

  it("publishing disables the button", () => {
    expect(describePublish(view({ status: "publishing" }))).toMatchObject({
      tone: "busy",
      headline: "Publicando…",
      publishLabel: "Publicando…",
      canPublish: false,
    });
  });

  it("failed", () => {
    expect(describePublish(view({ status: "failed" }))).toMatchObject({
      tone: "error",
      headline: "La última publicación falló",
      publishLabel: "Reintentar publicación",
      canPublish: true,
    });
  });

  it("pending dice que hay cambios, sin número ni lista", () => {
    expect(describePublish(view({ status: "pending" }))).toMatchObject({
      tone: "warn",
      headline: "Hay cambios sin publicar",
      detail: null,
      publishLabel: "Publicar tienda",
      canPublish: true,
    });
  });
});

describe("relativeTime", () => {
  const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
  it("covers the four ranges", () => {
    expect(relativeTime(ago(30_000), NOW)).toBe("hace un momento");
    expect(relativeTime(ago(5 * 60_000), NOW)).toBe("hace 5 min");
    expect(relativeTime(ago(3 * 3_600_000), NOW)).toBe("hace 3 h");
    expect(relativeTime(ago(2 * 86_400_000), NOW)).toBe("hace 2 d");
  });
});

describe("publishErrorMessage", () => {
  it("maps known publish errors to plain Spanish", () => {
    expect(publishErrorMessage(new Error("already_publishing"))).toBe(
      "Ya hay una publicación en curso",
    );
    expect(publishErrorMessage(new Error("publish_blocked_billing"))).toBe(
      "Este negocio está pausado por pago",
    );
    // «catalog_not_panel» ya no existe (B10): se trata como cualquier error desconocido.
    expect(publishErrorMessage(new Error("catalog_not_panel"))).toBe(
      publishErrorMessage(new Error("algo_raro")),
    );
    expect(
      publishErrorMessage(new Error("publish_blocked_catalog_empty")),
    ).toBe("Añade al menos un producto activo");
    expect(publishErrorMessage(new Error("publish_blocked_site_url"))).toBe(
      "La web debe terminar en .mimbri.com (o en .pages.dev si ya existía)",
    );
    expect(publishErrorMessage(new Error("publish_blocked_no_telegram"))).toBe(
      "Falta conectar el Telegram del dueño",
    );
    expect(publishErrorMessage(new Error("publish_not_configured"))).toBe(
      "La publicación aún no está configurada (faltan claves de GitHub)",
    );
  });

  it("returns null for unknown errors so the caller can fall back", () => {
    expect(publishErrorMessage(new Error("boom"))).toBeNull();
    expect(publishErrorMessage("no es Error")).toBeNull();
  });
});

describe("badgeText", () => {
  it("muestra publicando, con cambios o nada", () => {
    expect(badgeText(false, null)).toBeNull();
    expect(badgeText(true, null)).toBe("Con cambios");
    expect(badgeText(true, "success")).toBe("Con cambios");
    expect(badgeText(true, "in_progress")).toBe("Publicando…");
    expect(badgeText(false, "queued")).toBe("Publicando…");
  });
});

describe("publishErrorMessage: ya no habla del Sheet", () => {
  it.each([
    "publish_blocked_no_sheet",
    "publish_blocked_sheet_unreadable",
    "publish_blocked_config_invalid",
  ])("%s ya no tiene texto propio", (code) => {
    expect(publishErrorMessage(new Error(code))).toBeNull();
  });
});

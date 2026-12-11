import { describe, expect, it } from "vitest";
import { publishStateText } from "./publish-state";

const NOW = Date.parse("2026-11-11T19:30:00.000Z");
const ZONE = "America/Guayaquil";

describe("publishStateText", () => {
  it("pending → «Tienes cambios sin publicar»", () => {
    expect(
      publishStateText({ state: "pending", lastPublishedAt: null }, NOW, ZONE),
    ).toBe("Tienes cambios sin publicar");
  });

  it("publishing → avisa que la tienda tarda 2 o 3 minutos", () => {
    expect(
      publishStateText(
        { state: "publishing", lastPublishedAt: "2026-11-11T19:29:00Z" },
        NOW,
        ZONE,
      ),
    ).toBe("Publicando… la tienda se actualiza en 2 o 3 minutos");
  });

  it("published hace 12 min → «Publicado hace 12 min»", () => {
    expect(
      publishStateText(
        { state: "published", lastPublishedAt: "2026-11-11T19:18:00Z" },
        NOW,
        ZONE,
      ),
    ).toBe("Publicado hace 12 min");
  });

  it("published hace 2 días → fecha y hora en la zona del negocio", () => {
    expect(
      publishStateText(
        { state: "published", lastPublishedAt: "2026-11-09T19:30:00Z" },
        NOW,
        ZONE,
      ),
    ).toBe("Publicado el 09/11 14:30");
  });

  it("published sin fecha legible → null", () => {
    expect(
      publishStateText(
        { state: "published", lastPublishedAt: null },
        NOW,
        ZONE,
      ),
    ).toBeNull();
  });

  it("unknown → null", () => {
    expect(
      publishStateText({ state: "unknown", lastPublishedAt: null }, NOW, ZONE),
    ).toBeNull();
  });
});

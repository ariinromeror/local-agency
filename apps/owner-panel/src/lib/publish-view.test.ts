import { describe, expect, it } from "vitest";
import {
  publishErrorText,
  publishScreen,
  requestSentText,
  type PublishScreen,
} from "./publish-view";
import type { PublishStatus } from "./publish-state";

const NOW = Date.parse("2026-11-11T19:30:00.000Z");
const ZONE = "America/Guayaquil"; // UTC-5
const STORE = "https://laesquina.mimbri.com";
const opts = { readOnly: false, storeUrl: STORE, nowMs: NOW, timeZone: ZONE };

const pending: PublishStatus = { state: "pending", lastPublishedAt: null };
const publishing: PublishStatus = {
  state: "publishing",
  lastPublishedAt: "2026-11-11T19:29:00.000000+00:00",
};
const published: PublishStatus = {
  state: "published",
  lastPublishedAt: "2026-11-11T19:18:00Z",
};
const unknown: PublishStatus = { state: "unknown", lastPublishedAt: null };

describe("publishScreen", () => {
  it("pending → cambios sin publicar y botón «Publicar cambios»", () => {
    const s = publishScreen(pending, opts);
    expect(s.kind).toBe("pending");
    expect(s.title).toBe("Tienes cambios sin publicar");
    expect(s.actionLabel).toBe("Publicar cambios");
  });

  it("publishing → solicitud enviada con la hora del negocio, sin botón y sin dar nada por confirmado", () => {
    const s = publishScreen(publishing, opts);
    expect(s.kind).toBe("publishing");
    expect(s.title).toBe("Publicación solicitada");
    expect(s.detail).toContain("14:29");
    expect(s.detail).toContain("No podemos comprobar");
    expect(s.actionLabel).toBeNull();
  });

  it("published → sin cambios por publicar, con la última solicitud y «Publicar de nuevo»", () => {
    const s = publishScreen(published, opts);
    expect(s.kind).toBe("clean");
    expect(s.title).toBe("No tienes cambios por publicar");
    expect(s.detail).toContain("hace 12 min");
    expect(s.actionLabel).toBe("Publicar de nuevo");
  });

  it("published hace más de un día → fecha y hora en la zona del negocio", () => {
    const s = publishScreen(
      { state: "published", lastPublishedAt: "2026-11-09T19:30:00Z" },
      opts,
    );
    expect(s.detail).toContain("el 09/11 14:30");
  });

  it("unknown → todavía no hay nada que publicar, sin botón", () => {
    const s = publishScreen(unknown, opts);
    expect(s.kind).toBe("never");
    expect(s.title).toBe("Todavía no hay nada que publicar");
    expect(s.actionLabel).toBeNull();
  });

  it("solo lectura manda sobre todo lo demás y apaga el botón", () => {
    for (const status of [pending, publishing, published, unknown, null]) {
      const s = publishScreen(status, { ...opts, readOnly: true });
      expect(s.kind).toBe("readonly");
      expect(s.actionLabel).toBeNull();
    }
  });

  it("sin dirección pública de la tienda → no disponible, sin botón", () => {
    const s = publishScreen(pending, { ...opts, storeUrl: null });
    expect(s.kind).toBe("unavailable");
    expect(s.title).toBe("Tu tienda aún no está disponible");
    expect(s.actionLabel).toBeNull();
  });

  it("sin estado todavía (falló la consulta) → no rompe y no ofrece publicar", () => {
    const s = publishScreen(null, opts);
    expect(s.kind).toBe("unknown");
    expect(s.actionLabel).toBeNull();
  });

  it("una fecha ilegible no rompe la pantalla de publicación", () => {
    const s = publishScreen(
      { state: "publishing", lastPublishedAt: "no es una fecha" },
      opts,
    );
    expect(s.kind).toBe("publishing");
    expect(s.detail).toContain("hace un momento");
  });

  it("ningún texto da por confirmado un éxito que el sistema no puede comprobar", () => {
    const all: PublishScreen[] = [
      pending,
      publishing,
      published,
      unknown,
      null,
    ].flatMap((status) => [
      publishScreen(status, opts),
      publishScreen(status, { ...opts, readOnly: true }),
      publishScreen(status, { ...opts, storeUrl: null }),
    ]);
    const texts = [
      ...all.flatMap((s) => [s.title, s.detail, s.actionLabel ?? ""]),
      requestSentText(NOW, ZONE),
      ...["publish_in_progress", "publish_failed", "publish_not_ready"].map(
        publishErrorText,
      ),
    ];
    for (const text of texts) {
      expect(text).not.toMatch(
        /éxito|correctamente|publicado con|actualizada|listo/i,
      );
    }
  });
});

describe("requestSentText", () => {
  it("dice la hora del negocio y que aún no está confirmado", () => {
    const text = requestSentText(NOW, ZONE);
    expect(text).toContain("14:30");
    expect(text).toContain("Aún no está confirmado");
  });
});

describe("publishErrorText", () => {
  it("cada fallo conocido dice qué hacer", () => {
    expect(publishErrorText("publish_in_progress")).toContain(
      "Ya hay una publicación en marcha",
    );
    expect(publishErrorText("publish_failed")).toContain("volver a intentarlo");
    expect(publishErrorText("publish_not_ready")).toContain("dirección");
    expect(publishErrorText("tenant_read_only")).toContain("solo lectura");
  });

  it("un código desconocido cae en el texto general de la API", () => {
    expect(publishErrorText("algo_raro")).toContain("Algo falló");
  });
});

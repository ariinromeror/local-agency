import { describe, expect, it } from "vitest";
import type {
  AltaIssue,
  AltaItem,
  AltaItemId,
  AltaStatus,
  AltaSummary,
  AltaView,
} from "./api";
import {
  STEP_NUMBER,
  STEP_TITLE,
  altaBadge,
  currentStep,
  firstIssueText,
  issueShort,
  itemText,
  openStep,
  publishBlock,
  statusLook,
} from "./alta-view";
import { fmtDate } from "./ui";

const CTX: AltaView["context"] = {
  site_url: "https://horno.pages.dev",
  store_name: "Horno",
  owner_name: "Ana",
  paid_until: "2026-12-01T00:00:00.000Z",
};

const STEPS: { id: AltaView["steps"][number]["id"]; items: AltaItemId[] }[] = [
  { id: "catalog", items: ["catalog_ready"] },
  { id: "web", items: ["site_saved", "turnstile"] },
  { id: "telegram", items: ["telegram"] },
  { id: "publish", items: ["billing", "site_live"] },
];

/** A view where every light is ok except the ones given. */
function view(
  over: Partial<Record<AltaItemId, AltaStatus | [AltaStatus, string]>> = {},
): AltaView {
  const steps = STEPS.map((s) => {
    const items: AltaItem[] = s.items.map((id) => {
      const o = over[id];
      if (o === undefined) return { id, status: "ok" };
      return Array.isArray(o)
        ? { id, status: o[0], reason: o[1] }
        : { id, status: o };
    });
    const real = items.filter((i) => i.status !== "waiting");
    const status: AltaStatus = real.some((i) => i.status === "missing")
      ? "missing"
      : real.some((i) => i.status === "warn")
        ? "warn"
        : "ok";
    return { id: s.id, status, items };
  });
  const all = steps.flatMap((s) => s.items);
  return {
    checked_at: "2026-11-09T12:00:00.000Z",
    missing: all.filter((i) => i.status === "missing").length,
    warn: all.filter((i) => i.status === "warn").length,
    steps,
    context: CTX,
  };
}

describe("step names and status looks", () => {
  it("numbers and names the 4 steps", () => {
    expect(STEP_NUMBER).toEqual({
      catalog: 1,
      web: 2,
      telegram: 3,
      publish: 4,
    });
    expect(STEP_TITLE).toEqual({
      catalog: "Catálogo",
      web: "Dirección web",
      telegram: "Avisos de pedidos (Telegram)",
      publish: "Publicar",
    });
  });

  it("each status has a word, a dot and a text color, written whole", () => {
    expect(statusLook("ok")).toEqual({
      word: "Listo",
      dot: "bg-[var(--color-ok)]",
      text: "text-[var(--color-ok)]",
    });
    expect(statusLook("warn")).toEqual({
      word: "Revisa",
      dot: "bg-[var(--color-warn)]",
      text: "text-[var(--color-warn)]",
    });
    expect(statusLook("missing")).toEqual({
      word: "Falta",
      dot: "bg-[var(--color-danger)]",
      text: "text-[var(--color-danger)]",
    });
    expect(statusLook("waiting")).toEqual({
      word: "Pendiente",
      dot: "bg-[var(--color-ink-soft)]",
      text: "text-[var(--color-ink-soft)]",
    });
  });
});

function text(
  id: AltaItemId,
  status: AltaStatus,
  reason?: string,
  data?: Record<string, unknown>,
  ctx = CTX,
) {
  const item: AltaItem = { id, status };
  if (reason !== undefined) item.reason = reason;
  if (data !== undefined) item.data = data;
  return itemText(item, ctx);
}

describe("itemText", () => {
  it.each([
    ["catalog_ready", "ok", undefined, "Hay productos con foto", null],
    [
      "catalog_ready",
      "ok",
      "legacy_sheet", // un resumen guardado antes de B10: ya no tiene texto propio
      "Hay productos con foto",
      null,
    ],
    [
      "catalog_ready",
      "missing",
      "no_products",
      "Falta cargar productos",
      "Abre el inventario y carga al menos un producto con foto.",
    ],
    [
      "catalog_ready",
      "warn",
      "unavailable",
      "No pude comprobar el catálogo ahora",
      "Pulsa «Volver a revisar» en un minuto.",
    ],
    [
      "site_saved",
      "missing",
      "no_site",
      "Falta la dirección web",
      "Pulsa «Usar esta dirección».",
    ],
    [
      "site_saved",
      "missing",
      "not_pages_dev",
      "La web debe terminar en .mimbri.com (o en .pages.dev si ya existía)",
      "Cámbiala en «Más opciones», arriba.",
    ],
    ["turnstile", "ok", undefined, "Antirrobot listo", null],
    [
      "turnstile",
      "warn",
      "not_confirmed",
      "Falta añadir la web al antirrobot",
      "Sigue los 4 pasos y pulsa «Ya lo hice».",
    ],
    ["turnstile", "waiting", undefined, "Antirrobot", "Primero guarda la web."],
    ["telegram", "ok", undefined, "Telegram conectado", null],
    [
      "telegram",
      "missing",
      "no_chat",
      "Falta conectar Telegram",
      "Genera el enlace y mándaselo al cliente.",
    ],
    [
      "billing",
      "missing",
      "paused",
      "Negocio pausado",
      "Reactívalo arriba para poder publicar.",
    ],
    [
      "billing",
      "missing",
      "billing_expired",
      "Pago vencido",
      "Registra el pago en «Registrar un cobro», abajo.",
    ],
    ["site_live", "ok", undefined, "La web abre bien", null],
    [
      "site_live",
      "warn",
      "site_down",
      "La web no responde",
      "Ábrela para comprobarlo; si sigue sin abrir, vuelve a publicar.",
    ],
    [
      "site_live",
      "waiting",
      undefined,
      "Web en vivo",
      "Aún no se ha publicado desde el CRM.",
    ],
  ] as const)("%s %s %s → «%s»", (id, status, reason, title, fix) => {
    expect(text(id, status, reason)).toEqual({ title, fix });
  });

  it("an unknown reason gives the status word and no fix", () => {
    expect(text("telegram", "missing", "algo_nuevo")).toEqual({
      title: "Falta",
      fix: null,
    });
  });

  it("site_saved ok shows the host", () => {
    expect(text("site_saved", "ok").title).toBe(
      "Web guardada: horno.pages.dev",
    );
  });

  it("billing ok shows the paid-until date, or just 'Pago al día'", () => {
    expect(text("billing", "ok").title).toBe(
      `Pago al día hasta ${fmtDate(CTX.paid_until)}`,
    );
    expect(
      text("billing", "ok", undefined, undefined, { ...CTX, paid_until: null })
        .title,
    ).toBe("Pago al día");
  });
});

describe("issueShort", () => {
  it.each([
    ["catalog_ready", "no_products", "cargar productos"],
    ["catalog_ready", "unavailable", "volver a revisar el catálogo"],
    ["site_saved", "no_site", "guardar la dirección web"],
    ["site_saved", "not_pages_dev", "cambiar la dirección web"],
    ["turnstile", "not_confirmed", "añadir la web al antirrobot"],
    ["telegram", "no_chat", "conectar Telegram"],
    ["billing", "paused", "reactivar el negocio"],
    ["billing", "billing_expired", "registrar el pago"],
    ["site_live", "site_down", "revisar que la web abra"],
  ] as const)("%s %s → %s", (item, reason, short) => {
    expect(issueShort({ item, reason })).toBe(short);
  });

  it("an unknown or missing reason is 'revisar el paso'", () => {
    expect(issueShort({ item: "telegram", reason: "otra" })).toBe(
      "revisar el paso",
    );
    expect(issueShort({ item: "telegram", reason: null })).toBe(
      "revisar el paso",
    );
  });
});

describe("which step is open, current and blocking", () => {
  it("openStep: first missing step, else first warn, else none", () => {
    expect(openStep(view({ catalog_ready: "warn", telegram: "missing" }))).toBe(
      "telegram",
    );
    expect(openStep(view({ turnstile: "warn" }))).toBe("web");
    expect(openStep(view())).toBeNull();
  });

  it("currentStep: number of the first step that is not ok", () => {
    expect(currentStep(view({ turnstile: "warn" }))).toBe(2);
    expect(currentStep(view())).toBeNull();
  });

  it("publishBlock names the first missing light's step and phrase", () => {
    expect(publishBlock(view({ telegram: ["missing", "no_chat"] }))).toBe(
      "No se puede publicar: falta el paso 3, conectar Telegram",
    );
  });

  it("publishBlock takes the earliest missing light", () => {
    expect(
      publishBlock(
        view({
          billing: ["missing", "paused"],
          catalog_ready: ["missing", "no_products"],
        }),
      ),
    ).toBe("No se puede publicar: falta el paso 1, cargar productos");
  });

  it("publishBlock lets warnings through, and null too", () => {
    expect(
      publishBlock(view({ turnstile: ["warn", "not_confirmed"] })),
    ).toBeNull();
    expect(publishBlock(null)).toBeNull();
  });
});

describe("firstIssueText and altaBadge", () => {
  const issue: AltaIssue = {
    step: "catalog",
    item: "catalog_ready",
    status: "missing",
    reason: "no_products",
  };
  const summary = (over: Partial<AltaSummary> = {}): AltaSummary => ({
    checked_at: "2026-11-09T10:00:00.000Z",
    missing: 0,
    warn: 0,
    first_issue: null,
    ...over,
  });

  it("firstIssueText", () => {
    expect(firstIssueText(null)).toBe("Sin revisar");
    expect(firstIssueText(summary())).toBe("Todo listo");
    expect(firstIssueText(summary({ missing: 1, first_issue: issue }))).toBe(
      "Paso 1: cargar productos",
    );
  });

  it("a summary saved by the old Sheet semaphore does not break the text", () => {
    const old = {
      step: "catalog",
      item: "sheet_saved",
      status: "missing",
      reason: "no_sheet",
    } as unknown as AltaIssue;
    expect(firstIssueText(summary({ missing: 1, first_issue: old }))).toBe(
      "Paso 1: revisar el paso",
    );
  });

  it("altaBadge", () => {
    expect(altaBadge(null)).toEqual({
      word: "Sin revisar",
      dot: "bg-[var(--color-ink-soft)]",
      text: "text-[var(--color-ink-soft)]",
    });
    expect(altaBadge(summary({ missing: 1, warn: 3 })).word).toBe("Falta");
    expect(altaBadge(summary({ warn: 1 })).word).toBe("Revisa");
    expect(altaBadge(summary()).word).toBe("Listo");
    expect(altaBadge(summary()).dot).toBe("bg-[var(--color-ok)]");
  });
});

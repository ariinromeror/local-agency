import { describe, expect, it } from "vitest";
import {
  canDelete,
  deleteDoneNotice,
  deleteTenantErrorText,
  nameMatches,
  tenantSummaryText,
} from "./tenant-delete-view";

const summary = (over = {}) => ({
  name: "Sol",
  slug: "sol",
  status: "paused",
  products: 12,
  photos: 38,
  orders: 5,
  payments: 2,
  ...over,
});

describe("tenantSummaryText", () => {
  it("cuenta lo que se pierde, en números", () => {
    expect(tenantSummaryText(summary())).toBe(
      "12 productos, 38 fotos, 5 pedidos, 2 cobros",
    );
  });
  it("dice «sin …» cuando no hay y usa el singular con uno", () => {
    expect(
      tenantSummaryText(
        summary({ products: 1, photos: 1, orders: 0, payments: 0 }),
      ),
    ).toBe("1 producto, 1 foto, sin pedidos, sin cobros");
    expect(
      tenantSummaryText(
        summary({ products: 0, photos: 0, orders: 1, payments: 1 }),
      ),
    ).toBe("sin productos, sin fotos, 1 pedido, 1 cobro");
  });
});

describe("canDelete", () => {
  it("un negocio pausado se puede borrar", () => {
    expect(
      canDelete({ slug: "sol", status: "paused", effective_status: "paused" }),
    ).toEqual({ ok: true });
  });
  it.each([
    ["active", "active"],
    ["trialing", "trialing"],
    ["canceled", "canceled"],
    ["active", "paused"],
  ])("estado %s (efectivo %s) pide pausar primero", (status, effective) => {
    expect(
      canDelete({ slug: "sol", status, effective_status: effective }),
    ).toEqual({ ok: false, reason: "Pausa el negocio primero." });
  });
  it.each(["demo-ropa", "prueba-a", "prueba-b"])(
    "%s lo usan las pruebas y no se borra, aunque esté pausado",
    (slug) => {
      expect(
        canDelete({ slug, status: "paused", effective_status: "paused" }),
      ).toEqual({
        ok: false,
        reason:
          "Este negocio lo usan las pruebas de la base y no se puede borrar.",
      });
    },
  );
});

describe("nameMatches", () => {
  it("exacto, sin contar espacios al principio ni al final", () => {
    expect(nameMatches("Panadería Sol", "Panadería Sol")).toBe(true);
    expect(nameMatches("  Panadería Sol \n", "Panadería Sol")).toBe(true);
  });
  it("otra mayúscula, otra letra o un espacio de más dentro no vale", () => {
    expect(nameMatches("panadería sol", "Panadería Sol")).toBe(false);
    expect(nameMatches("Panaderia Sol", "Panadería Sol")).toBe(false);
    expect(nameMatches("Panadería  Sol", "Panadería Sol")).toBe(false);
    expect(nameMatches("", "Panadería Sol")).toBe(false);
  });
});

describe("deleteTenantErrorText", () => {
  it.each([
    ["tenant_not_paused", "Pausa el negocio primero."],
    ["tenant_not_found", "Este negocio ya no existe."],
  ])("%s", (code, text) => {
    expect(deleteTenantErrorText(code)).toBe(text);
  });
  it("el nombre que no coincide y el negocio protegido tienen su frase", () => {
    expect(deleteTenantErrorText("confirm_mismatch")).toContain("nombre");
    expect(deleteTenantErrorText("tenant_protected")).toContain("pruebas");
  });
  it("lo demás sale en lenguaje cotidiano, sin el código", () => {
    expect(deleteTenantErrorText("request_failed")).not.toContain(
      "request_failed",
    );
  });
});

describe("deleteDoneNotice", () => {
  const result = (over = {}) => ({
    deleted: true as const,
    photos_removed: 2,
    owner_access: "none" as const,
    address: "none" as const,
    ...over,
  });
  it("sin problemas no hay aviso (se vuelve a la lista)", () => {
    expect(deleteDoneNotice(result())).toBeNull();
    expect(deleteDoneNotice(result({ address: "queued" }))).toBeNull();
  });
  it("si la dirección no se pudo lanzar, dice que se quitará aparte", () => {
    expect(deleteDoneNotice(result({ address: "failed" }))).toBe(
      "El negocio se borró, pero la dirección no se pudo quitar sola: se quitará aparte.",
    );
  });
});

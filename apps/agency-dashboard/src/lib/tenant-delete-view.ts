import type { AgencyTenant, DeleteSummary, DeleteTenantResult } from "./api";
import { isInternalTenant } from "./internal-tenants";
import { errorAmigable } from "./ui";

const count = (n: number, one: string, many: string, none: string): string =>
  n === 0 ? none : n === 1 ? `1 ${one}` : `${n} ${many}`;

/** «12 productos, 38 fotos, 5 pedidos, 2 cobros»: lo que se pierde, en números. */
export function tenantSummaryText(s: DeleteSummary): string {
  return [
    count(s.products, "producto", "productos", "sin productos"),
    count(s.photos, "foto", "fotos", "sin fotos"),
    count(s.orders, "pedido", "pedidos", "sin pedidos"),
    count(s.payments, "cobro", "cobros", "sin cobros"),
  ].join(", ");
}

/**
 * Si el negocio se puede borrar. La base decide con el estado guardado (no el efectivo, que
 * puede ser «pausado» solo por la gracia de cobro), así que la pantalla mira el mismo.
 */
export function canDelete(
  t: Pick<AgencyTenant, "slug" | "status" | "effective_status">,
): { ok: true } | { ok: false; reason: string } {
  if (isInternalTenant(t.slug)) {
    return {
      ok: false,
      reason:
        "Este negocio lo usan las pruebas de la base y no se puede borrar.",
    };
  }
  if (t.status !== "paused") {
    return { ok: false, reason: "Pausa el negocio primero." };
  }
  return { ok: true };
}

/** El nombre escrito coincide con el del negocio (exacto; solo se ignoran los bordes). */
export function nameMatches(typed: string, name: string): boolean {
  return typed.trim() === name;
}

export function deleteTenantErrorText(code: string): string {
  switch (code) {
    case "tenant_not_paused":
      return "Pausa el negocio primero.";
    case "tenant_not_found":
      return "Este negocio ya no existe.";
    case "confirm_mismatch":
      return "El nombre no coincide. Escríbelo igual que aparece arriba.";
    case "tenant_protected":
      return "Este negocio lo usan las pruebas de la base y no se puede borrar.";
    default:
      return errorAmigable(new Error(code));
  }
}

/** Aviso tras borrar; `null` = todo bien y se vuelve a la lista sin más. */
export function deleteDoneNotice(r: DeleteTenantResult): string | null {
  return r.address === "failed"
    ? "El negocio se borró, pero la dirección no se pudo quitar sola: se quitará aparte."
    : null;
}

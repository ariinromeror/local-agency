import { fetchPublishStatus } from "./publish-data";
import { loadMe } from "./shell";

const EVENT = "publish-state";

/** Las pantallas que ya saben si hay cambios pendientes se lo dicen al punto del menú (sin otra petición). */
export function announcePublishState(pending: boolean): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { pending } }));
}

/**
 * Punto amarillo del menú: se enciende solo si hay cambios sin publicar (no hay número: el sistema
 * no sabe cuántos son). Si la consulta falla, el negocio es de solo lectura o aún no tiene tienda
 * pública, no se muestra ni molesta. Se actualiza al abrir cada pantalla, al volver a verla y cuando Publicar avisa.
 */
export async function initPublishDot(): Promise<void> {
  const dots = document.querySelectorAll<HTMLElement>("[data-publish-dot]");
  if (dots.length === 0) return;
  const opener = document.getElementById("nav-open");
  const baseLabel = opener?.getAttribute("aria-label") ?? "";

  const show = (on: boolean): void => {
    for (const dot of dots) dot.hidden = !on;
    opener?.setAttribute(
      "aria-label",
      on ? `${baseLabel} (hay cambios sin publicar)` : baseLabel,
    );
  };

  async function check(): Promise<void> {
    try {
      const me = await loadMe();
      // Sin permiso o sin dirección pública no se puede publicar: no se invita a hacerlo.
      if (me.readOnly || me.tenant.storeUrl === null) return show(false);
      show((await fetchPublishStatus()).state === "pending");
    } catch {
      // Sin dato no se afirma nada: el punto queda como estaba.
    }
  }

  window.addEventListener(EVENT, (event) => {
    show((event as CustomEvent<{ pending: boolean }>).detail.pending);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void check();
  });
  await check();
}

import { ownerFetch } from "./api";
import { announcePublishState } from "./publish-dot";
import { publishStateText, type PublishStatus } from "./publish-state";
import { businessZone, loadMe } from "./shell";

/** Igual que la ventana de `owner-api`: pasado ese tiempo el build ya terminó. */
const RECHECK_MS = 3 * 60_000;

/**
 * Aviso de cambios sin publicar en Catálogo y Ajustes. Publicar ya no se hace aquí: el aviso solo
 * dice que hay cambios y lleva a la sección Publicar.
 * - `catalog`: «Tienes cambios sin publicar» con enlace, y «Publicando…» mientras se publica.
 * - `settings`: solo «Tienes cambios sin publicar», con el enlace.
 * Cada vez que consulta el estado también se lo dice al punto del menú, así se enciende o se apaga
 * sin recargar. Es un extra: si falla la petición o el negocio es de solo lectura, se oculta sin molestar.
 */
export function initPublishState(
  target: HTMLElement,
  mode: "catalog" | "settings",
): { refresh(): Promise<void> } {
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function hide(): void {
    target.hidden = true;
    target.replaceChildren();
  }

  async function refresh(): Promise<void> {
    const mine = ++asked;
    clearTimeout(timer);
    try {
      const me = await loadMe();
      if (me.readOnly) {
        announcePublishState(false);
        return hide();
      }
      const status = await ownerFetch<PublishStatus>("/publish/status");
      if (mine !== asked) return;
      announcePublishState(
        status.state === "pending" && me.tenant.storeUrl !== null,
      );
      const text = publishStateText(status, Date.now(), businessZone(me));
      const show =
        status.state === "pending" ||
        (mode === "catalog" && status.state === "publishing");
      if (text === null || !show) return hide();
      target.replaceChildren(document.createTextNode(text));
      if (status.state === "pending") {
        const link = document.createElement("a");
        link.href = "/publicar";
        link.textContent = "Ir a Publicar";
        link.className = "link inline-flex min-h-11 items-center";
        target.append(link);
      }
      target.hidden = false;
      if (status.state === "publishing") {
        timer = setTimeout(() => void refresh(), RECHECK_MS);
      }
    } catch {
      if (mine === asked) hide();
    }
  }

  // Al volver a ver la pantalla (otra pestaña o la app en segundo plano) el estado pudo cambiar.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refresh();
  });

  return { refresh };
}

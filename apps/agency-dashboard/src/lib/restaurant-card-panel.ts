import { fetchRestaurantCard } from "./api";
import { cardRows } from "./restaurant-card-view";
import { el } from "./ui";

/**
 * «Restaurante» en la página del negocio: solo lectura, solo si el rubro es restaurante. Los
 * textos entran con `textContent`. Si la ficha no carga, la sección se queda escondida.
 */
export async function initRestaurantCard(
  tenantId: string,
  templateId: string | null | undefined,
): Promise<void> {
  if (templateId !== "restaurante") return;
  try {
    const card = await fetchRestaurantCard(tenantId);
    const list = el<HTMLElement>("restaurant-rows");
    list.replaceChildren();
    for (const row of cardRows(card, Date.now())) {
      const wrap = document.createElement("div");
      const dt = document.createElement("dt");
      dt.className = "text-xs text-[var(--color-ink-soft)]";
      dt.textContent = row.label;
      const dd = document.createElement("dd");
      dd.className = "text-lg font-semibold";
      dd.textContent = row.value;
      wrap.append(dt, dd);
      list.append(wrap);
    }
    el<HTMLElement>("restaurant-card").classList.remove("hidden");
  } catch {
    /* sin ficha no pasa nada: el resto de la página sigue igual */
  }
}

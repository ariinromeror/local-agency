import { byId } from "./panel-common";
import type { OrdersFilters } from "./orders-filters";

/** Lo que espera el buscador tras la última tecla antes de pedir los pedidos. */
const SEARCH_DELAY_MS = 300;

/**
 * Los cuatro controles de /pedidos. Los desplegables y la fecha avisan al momento; el buscador
 * espera `SEARCH_DELAY_MS` tras la última tecla. `set` pone los controles con unos filtros
 * (sin avisar).
 */
export function initOrderControls(
  initial: OrdersFilters,
  onChange: (f: OrdersFilters) => void,
): { set(f: OrdersFilters): void } {
  const q = byId<HTMLInputElement>("f-q");
  const status = byId<HTMLSelectElement>("f-status");
  const day = byId<HTMLSelectElement>("f-day");
  const pick = byId<HTMLInputElement>("f-day-pick");
  const pickWrap = byId("f-day-pick-wrap");
  const sort = byId<HTMLSelectElement>("f-sort");
  let timer: number | undefined;

  function read(): OrdersFilters {
    return {
      status: status.value as OrdersFilters["status"],
      day: day.value as OrdersFilters["day"],
      pickedDay: pick.value,
      q: q.value,
      sort: sort.value as OrdersFilters["sort"],
    };
  }

  function set(f: OrdersFilters): void {
    window.clearTimeout(timer);
    q.value = f.q;
    status.value = f.status;
    day.value = f.day;
    pick.value = f.pickedDay;
    sort.value = f.sort;
    pickWrap.hidden = f.day !== "pick";
  }

  function changedNow(): void {
    window.clearTimeout(timer);
    pickWrap.hidden = day.value !== "pick";
    onChange(read());
  }

  for (const control of [status, day, pick, sort]) {
    control.addEventListener("change", changedNow);
  }
  q.addEventListener("input", () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => onChange(read()), SEARCH_DELAY_MS);
  });

  set(initial);
  return { set };
}

import { dayInZone } from "@local-saas-engine/core/local-day";
import { confirmOrder, fetchOrders } from "./orders-data";
import { renderCard } from "./orders-card";
import { initOrderControls } from "./orders-controls";
import {
  DEFAULT_FILTERS,
  emptyText,
  filtersForCode,
  groupByDay,
  isDefaultFilters,
  moreText,
  ordersQuery,
  resultText,
  type OrdersFilters,
} from "./orders-filters";
import { dayTitle } from "./day-text";
import { confirmWhatsAppUrl, openWhatsApp } from "./orders-view";
import type { OrdersPage, OwnerOrder, ShortItem } from "./orders-types";
import {
  byId,
  classifyError,
  applyFailure,
  el,
  initBands,
  startAutoRefresh,
  type Bands,
  type Flags,
  type Failure,
} from "./panel-common";
import { businessZone, quickMe, type Me } from "./shell";
import { apiErrorText, OwnerApiError } from "./api";

const NO_ORDERS: OrdersPage = { orders: [], more: false };

/** Abre WhatsApp en otra pestaña; devuelve null si el navegador lo bloqueó. */
function openWindow(url: string): Window | null {
  const win = window.open(url, "_blank");
  if (win) win.opener = null;
  return win;
}

/** Texto de error para una tarjeta cuando falla «Confirmar». */
function cardErrorText(failure: Failure): string {
  if (failure.kind === "offline") return apiErrorText("offline");
  if (failure.kind === "readonly") return apiErrorText("tenant_read_only");
  if (failure.kind === "blocked" || failure.kind === "error")
    return failure.text;
  return "";
}

function decodeHash(): string | null {
  const raw = location.hash.replace(/^#/, "");
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Pantalla /pedidos: una lista con buscador, estado, día y orden, y «Confirmar por WhatsApp». */
export async function initOrders(): Promise<void> {
  const controls = byId("orders-controls");
  const refreshBtn = byId<HTMLButtonElement>("orders-refresh");
  const clearBtn = byId<HTMLButtonElement>("orders-clear");
  const count = byId("orders-count");
  const more = byId("orders-more");
  const status = byId("orders-status");
  const note = byId("orders-note");
  const list = byId("orders-list");

  let me: Me | null = null;
  let page: OrdersPage = NO_ORDERS;
  let hashCode: string | null = decodeHash();
  let filters: OrdersFilters = hashCode
    ? filtersForCode(hashCode)
    : DEFAULT_FILTERS;
  /** Los filtros con los que se pidió `page` (los controles pueden ir por delante si la carga falla). */
  let shown: OrdersFilters = filters;
  let loaded = false;
  let attempted = false;
  /** Número de la última petición: una respuesta que llega con otro número se descarta. */
  let seq = 0;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  let highlight: string | null = null;
  const busy = new Set<string>();
  const shorts = new Map<string, ShortItem[]>();
  const errors = new Map<string, string>();
  /** Pedidos confirmados cuya ventana de WhatsApp se bloqueó: se quedan hasta que cambie un filtro. */
  const notices = new Map<string, OwnerOrder>();

  const bands: Bands = initBands(() => void load(true));

  function visibleOrders(): OwnerOrder[] {
    const extra = [...notices.values()].filter(
      (n) => !page.orders.some((o) => o.code === n.code),
    );
    const sign = shown.sort === "newest" ? -1 : 1;
    return [...page.orders, ...extra].sort(
      (a, b) => sign * (Date.parse(a.createdAt) - Date.parse(b.createdAt)),
    );
  }

  function render(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly && !flags.blocked);
    controls.hidden = flags.blocked;
    if (flags.blocked) {
      list.replaceChildren();
      list.hidden = true;
      status.hidden = true;
      return;
    }
    if (!me || !loaded) {
      list.hidden = true;
      status.hidden = false;
      status.textContent = !attempted
        ? "Cargando…"
        : flags.offline
          ? "Todavía no hay datos que mostrar."
          : "No pudimos cargar los pedidos.";
      return;
    }
    list.hidden = false;
    clearBtn.hidden = isDefaultFilters(filters);

    const active = document.activeElement as HTMLElement | null;
    const focusKey = active?.dataset["action"]
      ? `[data-action="${active.dataset["action"]}"][data-code="${CSS.escape(active.dataset["code"] ?? "")}"]`
      : null;

    const items = visibleOrders();
    const zone = businessZone(me);
    const now = Date.now();
    const today = dayInZone(now, zone);
    const canConfirm = !flags.offline && !flags.readOnly;
    const sections = groupByDay(items, zone).map((group) => {
      const cards = el("ul", "list-frame");
      for (const order of group.orders) {
        const confirmedNow = notices.has(order.code);
        cards.append(
          renderCard(order, confirmedNow ? "confirmed" : order.status, {
            currency: me!.tenant.currency,
            now,
            timeZone: zone,
            canConfirm,
            busy: busy.has(order.code),
            highlight: order.code === highlight,
            whatsAppUrl: confirmWhatsAppUrl(order, me!.tenant),
            shortItems: shorts.get(order.code) ?? null,
            error: errors.get(order.code) ?? null,
            confirmedNotice: confirmedNow,
          }),
        );
      }
      const section = el("section", "flex flex-col gap-3");
      section.append(el("h2", "t-heading", dayTitle(group.day, today)), cards);
      return section;
    });
    list.replaceChildren(...sections);

    // Solo se reescribe si cambia: la región es aria-live y no debe repetirse en cada recarga.
    const countText = resultText(items.length);
    if (count.textContent !== countText) count.textContent = countText;
    // El resaltador marca los pedidos nuevos a la vista (solo presentación).
    count.classList.toggle("mark", shown.status === "new" && items.length > 0);
    more.textContent = moreText(shown.sort);
    more.hidden = !page.more;
    status.hidden = items.length !== 0;
    status.textContent = items.length === 0 ? emptyText(shown) : "";

    if (focusKey) {
      const again = list.querySelector<HTMLElement>(focusKey);
      if (again) again.focus();
      else list.focus();
    }
  }

  function showHashTarget(): void {
    const code = hashCode;
    hashCode = null;
    if (!code) return;
    if (!page.orders.some((o) => o.code === code)) {
      note.textContent = `No encontramos el pedido ${code}.`;
      note.hidden = false;
      return;
    }
    highlight = code;
    render();
    list
      .querySelector<HTMLElement>(`[data-code="${CSS.escape(code)}"]`)
      ?.scrollIntoView({ block: "center" });
  }

  /** `freshMe`: vuelve a preguntar `GET /me` (al refrescar); al cambiar un filtro se reutiliza. */
  async function load(freshMe = false): Promise<void> {
    const mine = ++seq;
    const asked = filters;
    attempted = true;
    try {
      if (navigator.onLine === false) {
        flags.offline = true;
        return;
      }
      const meNow = await quickMe(freshMe, (m) => {
        flags.readOnly = m.readOnly;
        render();
      });
      const next = await fetchOrders(
        ordersQuery(asked, Date.now(), businessZone(meNow)),
      );
      if (mine !== seq) return;
      me = meNow;
      page = next;
      shown = asked;
      flags.offline = false;
      flags.blocked = false;
      flags.readOnly = me.readOnly;
      loaded = true;
      bands.setError(null);
      showHashTarget();
    } catch (err) {
      if (mine !== seq) return;
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (applyFailure(failure, flags, bands).clearData) page = NO_ORDERS;
    } finally {
      if (mine === seq) render();
    }
  }

  function finishConfirmed(order: OwnerOrder): void {
    const leaves = filters.status === "new";
    page = {
      ...page,
      orders: leaves
        ? page.orders.filter((o) => o.code !== order.code)
        : page.orders.map((o) =>
            o.code === order.code
              ? {
                  ...o,
                  status: "confirmed",
                  confirmedAt: new Date().toISOString(),
                }
              : o,
          ),
    };
    shorts.delete(order.code);
    const confirmed: OwnerOrder = { ...order, status: "confirmed" };
    const url = me ? confirmWhatsAppUrl(confirmed, me.tenant) : null;
    if (!url || !openWhatsApp(url, openWindow))
      notices.set(order.code, confirmed);
  }

  async function confirm(code: string, force: boolean): Promise<void> {
    const order = page.orders.find(
      (o) => o.code === code && o.status === "new",
    );
    if (!order || busy.has(code)) return;
    let needsReload = false;
    busy.add(code);
    errors.delete(code);
    render();
    try {
      const result = await confirmOrder(code, force);
      if (result.status === "short") shorts.set(code, result.short);
      else {
        // «confirmed» y «already_confirmed» son éxito: se abre WhatsApp igual.
        finishConfirmed(order);
        needsReload = true;
      }
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (
        failure.kind !== "error" &&
        applyFailure(failure, flags, bands).clearData
      ) {
        page = NO_ORDERS;
      }
      errors.set(code, cardErrorText(failure));
      if (err instanceof OwnerApiError && err.code === "order_not_found") {
        needsReload = true;
      }
    } finally {
      busy.delete(code);
      render();
      if (needsReload) void load(true);
    }
  }

  function changeFilters(next: OrdersFilters): void {
    filters = next;
    hashCode = null;
    notices.clear();
    highlight = null;
    note.hidden = true;
    void load();
  }

  const inputs = initOrderControls(filters, changeFilters);
  clearBtn.addEventListener("click", () => {
    inputs.set(DEFAULT_FILTERS);
    changeFilters(DEFAULT_FILTERS);
  });
  refreshBtn.addEventListener("click", () => {
    notices.clear();
    void load(true);
  });
  list.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-action]",
    );
    const code = target?.dataset["code"];
    if (!target || !code) return;
    const action = target.dataset["action"];
    if (action === "confirm") void confirm(code, false);
    else if (action === "force") void confirm(code, true);
    else if (action === "cancel") {
      shorts.delete(code);
      render();
    }
  });
  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });

  render();
  startAutoRefresh(() => void load(true));
  await load();
}

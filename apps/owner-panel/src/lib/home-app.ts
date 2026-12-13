import { fetchOrders } from "./orders-data";
import { agoText, moneyText } from "./orders-view";
import { fetchSales } from "./sales-data";
import { fetchCatalog } from "./catalog-data";
import { lowStockNames, lowStockText } from "./catalog-view";
import { presetRange } from "./sales-range";
import { todayText, type SalesResult } from "./sales-view";
import type { OwnerOrder } from "./orders-types";
import {
  byId,
  classifyError,
  countText,
  el,
  applyFailure,
  initBands,
  type Flags,
  startAutoRefresh,
} from "./panel-common";
import { syncBadge } from "./badge";
import { initPushCard } from "./push-card";
import { quickMe, type Me, businessZone } from "./shell";
import { homeTarget } from "./hoy-view";

/** Cuántos pedidos nuevos se listan en Inicio (el resto, en «Ver todos»). */
const RECENT = 5;

/** Pantalla Inicio: saludo, pedidos nuevos (hasta 5) y las ventas de hoy (las cuenta el servidor). */
export async function initHome(): Promise<void> {
  const hello = byId("home-hello");
  const content = byId("home-content");
  const status = byId("home-status");
  const newCount = byId("home-new-count");
  const newList = byId("home-new-list");
  const newEmpty = byId("home-new-empty");
  const seeAll = byId("home-see-all");
  const today = byId("home-today");
  const low = byId("home-low");
  const lowText = byId("home-low-text");

  let loaded = false;
  let attempted = false;
  let loading = false;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };

  const bands = initBands(() => void load());
  const pushCard = initPushCard();

  function paint(
    me: Me,
    fresh: OwnerOrder[],
    more: boolean,
    sales: SalesResult,
    lowNames: string[],
  ): void {
    low.hidden = lowNames.length === 0;
    lowText.textContent = lowNames.length > 0 ? lowStockText(lowNames) : "";
    hello.textContent = `Hola, ${me.tenant.name}`;
    pushCard.show(me);
    // El mismo contador de «Pedidos nuevos», también en el ícono de la app instalada.
    void syncBadge(fresh.length);
    newCount.textContent = countText(fresh.length, more);
    newEmpty.hidden = fresh.length > 0;
    seeAll.hidden = fresh.length === 0;
    const now = Date.now();
    newList.replaceChildren(
      ...fresh.slice(0, RECENT).map((order) => {
        const item = el("li");
        const link = el(
          "a",
          "flex min-h-14 items-start justify-between gap-3 px-4 py-3 hover:bg-[var(--color-paper)] focus-visible:bg-[var(--color-accent-soft)] focus-visible:outline-offset-[-3px]",
        );
        link.href = `/pedidos#${encodeURIComponent(order.code)}`;
        const who = el("span", "flex min-w-0 flex-col");
        who.append(
          el("span", "num font-semibold", order.code),
          el("span", "t-secondary break-words", order.buyerName),
        );
        const amount = el(
          "span",
          "flex shrink-0 flex-col items-end text-right",
        );
        amount.append(
          el(
            "span",
            "num font-semibold",
            moneyText(order.totalMinor, me.tenant.currency),
          ),
          el("span", "t-meta", agoText(order.createdAt, now, businessZone(me))),
        );
        link.append(who, amount);
        item.append(link);
        return item;
      }),
    );
    today.textContent = todayText(
      sales.count,
      sales.totalMinor,
      me.tenant.currency,
    );
  }

  function render(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly && !flags.blocked);
    content.hidden = flags.blocked || !loaded;
    status.hidden = flags.blocked || loaded;
    status.textContent = !attempted
      ? "Cargando…"
      : flags.offline
        ? "Todavía no hay datos que mostrar."
        : "No pudimos cargar el resumen.";
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    attempted = true;
    try {
      if (navigator.onLine === false) {
        flags.offline = true;
        return;
      }
      const me = await quickMe(loaded, (m) => {
        flags.readOnly = m.readOnly;
        render();
      });
      // Un restaurante entra por «Hoy»; las demás tiendas siguen aquí.
      const target = homeTarget(me.tenant.vertical);
      if (target !== null) {
        location.replace(target);
        return;
      }
      const day = presetRange("today", Date.now(), businessZone(me)).from;
      const [page, sales, lowNames] = await Promise.all([
        fetchOrders("status=new&sort=newest"),
        fetchSales(day, day),
        // El aviso es un extra: si el catálogo no carga, Inicio se ve igual, sin tarjeta.
        fetchCatalog()
          .then((c) => lowStockNames(c.products))
          .catch(() => []),
      ]);
      paint(me, page.orders, page.more, sales, lowNames);
      flags.offline = false;
      flags.blocked = false;
      flags.readOnly = me.readOnly;
      loaded = true;
      bands.setError(null);
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      applyFailure(failure, flags, bands);
    } finally {
      loading = false;
      render();
    }
  }

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  startAutoRefresh(() => void load());
  await load();
}

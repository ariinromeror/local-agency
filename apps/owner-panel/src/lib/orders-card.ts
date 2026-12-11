import { el } from "./panel-common";
import {
  agoText,
  fulfillmentText,
  lineText,
  moneyText,
  shortText,
} from "./orders-view";
import type { OwnerOrder, OwnerOrderLine, ShortItem } from "./orders-types";

/** Lo que la tarjeta necesita saber de la pantalla. */
export type CardContext = {
  currency: string;
  now: number;
  /** Zona horaria del negocio, para la hora de cada pedido. */
  timeZone: string;
  /** Los botones de confirmar se apagan sin conexión o en solo lectura. */
  canConfirm: boolean;
  busy: boolean;
  highlight: boolean;
  /** Enlace de WhatsApp con el mensaje (null si el pedido no trae teléfono). */
  whatsAppUrl: string | null;
  /** Faltantes de stock a la espera de «Confirmar igual» o «Cancelar». */
  shortItems: ShortItem[] | null;
  /** Error de la última acción sobre esta tarjeta. */
  error: string | null;
  /** Se confirmó hace un momento y el navegador no dejó abrir WhatsApp. */
  confirmedNotice: boolean;
};

/** Cuántos productos se ven en la fila; el resto se pliega en «Ver … más». */
const LINES_SHOWN = 3;

/** Botón de ancho completo en el móvil; en escritorio, de su tamaño. Toque ≥ 44 px. */
const ACTION =
  "inline-flex min-h-11 w-full items-center justify-center rounded-lg border px-4 font-semibold sm:w-auto lg:w-auto disabled:cursor-not-allowed";
/** Lo que espera por ti (confirmar): amarillo. Solo para eso. */
const ATTENTION = `${ACTION} border-[var(--color-mark)] bg-[var(--color-mark)] text-[var(--color-on-mark)] enabled:hover:border-[var(--color-mark-strong)] enabled:hover:bg-[var(--color-mark-strong)] disabled:border-[var(--color-line)] disabled:bg-[var(--color-paper)] disabled:text-[var(--color-ink-soft)]`;
/** Acción principal de la fila (escribir por WhatsApp): tinta. */
const INK = `${ACTION} border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-on-accent)] hover:border-[var(--color-accent-strong)] hover:bg-[var(--color-accent-strong)]`;
/** Acción secundaria (cancelar). */
const QUIET = `${ACTION} border-[var(--color-field-line)] bg-[var(--color-panel)] text-[var(--color-ink)] enabled:hover:border-[var(--color-ink)] disabled:border-[var(--color-line)] disabled:bg-[var(--color-paper)] disabled:text-[var(--color-ink-soft)]`;

function actionButton(
  label: string,
  action: string,
  code: string,
  className: string,
  disabled: boolean,
): HTMLButtonElement {
  const button = el("button", className, label);
  button.type = "button";
  button.disabled = disabled;
  button.dataset["action"] = action;
  button.dataset["code"] = code;
  return button;
}

function whatsAppLink(label: string, url: string, code: string): HTMLElement {
  const link = el("a", INK, label);
  link.href = url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.dataset["action"] = "open-link";
  link.dataset["code"] = code;
  return link;
}

function lineList(lines: OwnerOrderLine[]): HTMLElement {
  const list = el("ul", "flex flex-col gap-1");
  for (const line of lines)
    list.append(el("li", "break-words", lineText(line)));
  return list;
}

function shortBlock(
  order: OwnerOrder,
  items: ShortItem[],
  ctx: CardContext,
): HTMLElement {
  const box = el("div", "band band-warn flex flex-col gap-2 lg:col-span-full");
  box.append(el("p", "font-semibold", "No alcanza el stock"));
  const list = el("ul", "list-disc pl-5");
  for (const item of items) list.append(el("li", "", shortText(item)));
  const buttons = el("div", "mt-1 flex flex-col gap-2 sm:flex-row");
  const force = actionButton(
    ctx.busy ? "Confirmando…" : "Confirmar igual",
    "force",
    order.code,
    ATTENTION,
    ctx.busy || !ctx.canConfirm,
  );
  const cancel = actionButton(
    "Cancelar",
    "cancel",
    order.code,
    QUIET,
    ctx.busy,
  );
  buttons.append(force, cancel);
  box.append(list, buttons);
  return box;
}

/** Una fila de pedido. Todo lo que viene del comprador o la base entra con `textContent`. */
export function renderCard(
  order: OwnerOrder,
  tab: "new" | "confirmed",
  ctx: CardContext,
): HTMLElement {
  const card = el(
    "li",
    `flex flex-col gap-4 p-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-start lg:gap-x-8 ${
      ctx.highlight
        ? "bg-[var(--color-accent-soft)]"
        : "bg-[var(--color-panel)]"
    }`,
  );
  card.id = `pedido-${order.code}`;
  card.dataset["code"] = order.code;

  // Columna 1: código, estado, comprador y entrega.
  const info = el("div", "flex min-w-0 flex-col gap-1");
  const head = el(
    "div",
    "flex flex-wrap items-center justify-between gap-x-3 gap-y-1",
  );
  const side = el("div", "flex items-center gap-3");
  side.append(
    el(
      "p",
      tab === "new" ? "tag tag-attention" : "tag tag-ok",
      tab === "new" ? "Nuevo" : "Confirmado",
    ),
    el(
      "p",
      "t-secondary whitespace-nowrap",
      agoText(order.createdAt, ctx.now, ctx.timeZone),
    ),
  );
  head.append(
    el("p", "num break-all text-base font-semibold", order.code),
    side,
  );
  info.append(
    head,
    el("p", "mt-1 break-words text-lg font-semibold", order.buyerName),
    el("p", "t-secondary", fulfillmentText(order.fulfillment)),
  );
  if (order.buyerPhone) {
    info.append(
      el("p", "t-secondary num break-all", `Teléfono ${order.buyerPhone}`),
    );
  }
  if (order.fulfillment === "delivery" && order.deliveryAddress) {
    info.append(el("p", "t-secondary break-words", order.deliveryAddress));
  }

  // Columna 2: productos, con los que sobran plegados.
  const products = el("div", "flex min-w-0 flex-col gap-2");
  products.append(lineList(order.lines.slice(0, LINES_SHOWN)));
  const rest = order.lines.slice(LINES_SHOWN);
  if (rest.length > 0) {
    const more = el("details");
    more.append(
      el(
        "summary",
        "link inline-flex min-h-11 cursor-pointer items-center",
        rest.length === 1
          ? "Ver 1 producto más"
          : `Ver ${rest.length} productos más`,
      ),
      lineList(rest),
    );
    products.append(more);
  }

  // Columna 3: importe y la acción principal.
  const pay = el(
    "div",
    "flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between lg:flex-col lg:items-end lg:justify-start",
  );
  pay.append(
    el(
      "p",
      "num whitespace-nowrap text-xl font-semibold",
      moneyText(order.totalMinor, ctx.currency),
    ),
  );
  card.append(info, products, pay);

  if (ctx.error) {
    const alert = el("p", "band band-danger lg:col-span-full", ctx.error);
    alert.setAttribute("role", "alert");
    card.append(alert);
  }

  if (ctx.confirmedNotice) {
    const notice = el(
      "div",
      "band band-ok flex flex-col gap-3 lg:col-span-full",
    );
    notice.setAttribute("role", "status");
    notice.append(
      el(
        "p",
        "font-semibold",
        ctx.whatsAppUrl
          ? "Pedido confirmado. Tu navegador no abrió WhatsApp solo."
          : "Pedido confirmado. El pedido no trae teléfono para escribirle.",
      ),
    );
    if (ctx.whatsAppUrl)
      notice.append(
        whatsAppLink("Abrir WhatsApp", ctx.whatsAppUrl, order.code),
      );
    card.append(notice);
    return card;
  }

  if (tab === "new") {
    if (ctx.shortItems) {
      card.append(shortBlock(order, ctx.shortItems, ctx));
    } else {
      pay.append(
        actionButton(
          ctx.busy ? "Confirmando…" : "Confirmar por WhatsApp",
          "confirm",
          order.code,
          ATTENTION,
          ctx.busy || !ctx.canConfirm,
        ),
      );
    }
  } else if (ctx.whatsAppUrl) {
    pay.append(
      whatsAppLink("Escribir por WhatsApp", ctx.whatsAppUrl, order.code),
    );
  } else {
    pay.append(el("p", "t-secondary", "Este pedido no trae teléfono."));
  }
  return card;
}

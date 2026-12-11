/**
 * Pure logic of the checkout page (no DOM): validation, order body, messages.
 * `checkout-page.ts` wires it to the page. Split from checkout.astro (audit AR-07).
 */
import {
  buildTelegramOpsCheckoutOrder,
  type TelegramOpsCheckoutStorageOrder,
} from "@local-saas-engine/core/order";
import {
  STORE_CURRENCY,
  composeBuyerPhone,
  validateBuyerName,
  validateOrderFulfillment,
  type CartItem,
  type OrderFulfillmentMethod,
} from "./cart";
import { PRICE_LOCALE } from "./price-locale";
import { turnstileErrorMessage } from "./turnstile-client";

export const CLOSED_MSG =
  "La tienda está cerrada hoy. Vuelve mañana o escríbenos por WhatsApp.";
export const UNAVAILABLE_MSG =
  "Un producto ya no está disponible. Revisa tu carrito.";
const SEND_FAILED_MSG =
  "No pudimos enviar el pedido. Intenta de nuevo en un momento.";

export function formatMoney(
  major: number,
  currency: string = STORE_CURRENCY,
): string {
  return new Intl.NumberFormat(PRICE_LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(major);
}

export function optionsLabel(item: CartItem): string {
  if (!item.options || Object.keys(item.options).length === 0) return "";
  return Object.values(item.options).join(", ");
}

/** BUG-025: in production never confirm an order that was not sent. https, or loopback http for previews. */
export function isSubmitUrlOk(url: string): boolean {
  return (
    /^https:\/\//i.test(url) ||
    /^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url)
  );
}

/** Buyer-facing text for an error code returned by the order Worker. */
export function submitErrorMessage(err: string): string {
  return (
    turnstileErrorMessage(err) ??
    (err.startsWith("sku_unavailable:")
      ? UNAVAILABLE_MSG
      : err === "store_closed"
        ? CLOSED_MSG
        : SEND_FAILED_MSG)
  );
}

export type FormInput = {
  name: string;
  method: OrderFulfillmentMethod;
  address: string;
  dial: string;
  local: string;
  consent: boolean;
  allowed: OrderFulfillmentMethod[];
  itemCount: number;
  storeClosed: boolean;
};

export type FormEvaluation = {
  /** Message to show under the form, or null. */
  error: string | null;
  buyerName: string | null;
  buyerPhone: string | null;
  fulfillmentOk: boolean;
  canSubmit: boolean;
};

export function evaluateForm(input: FormInput): FormEvaluation {
  const nameResult = validateBuyerName(input.name);
  const fulfillment = validateOrderFulfillment({
    method: input.method,
    address: input.method === "delivery" ? input.address : null,
    allowed: input.allowed,
  });
  const phone = composeBuyerPhone(input.dial, input.local);

  let error: string | null = null;
  let buyerName: string | null = null;
  let buyerPhone: string | null = null;

  if (input.name.trim() !== "" && !nameResult.valid) {
    error = nameResult.error;
  } else if (nameResult.valid) {
    buyerName = nameResult.value;
  }

  if (!error && input.method === "delivery" && input.address.trim() !== "") {
    if (!fulfillment.valid) error = fulfillment.error;
  } else if (
    !error &&
    input.method === "delivery" &&
    input.address.trim() === ""
  ) {
    // leave submit disabled; show the hint only after the field is touched
  } else if (!error && !fulfillment.valid && input.name.trim() !== "") {
    error = fulfillment.error;
  }

  if (input.local.trim() === "") {
    // no phone error until typing
  } else if (!phone.valid) {
    error = phone.error;
  } else {
    buyerPhone = phone.digits;
  }

  const canSubmit =
    !input.storeClosed &&
    input.itemCount > 0 &&
    input.consent &&
    buyerName != null &&
    buyerPhone != null &&
    fulfillment.valid;
  return {
    error,
    buyerName,
    buyerPhone,
    fulfillmentOk: fulfillment.valid,
    canSubmit,
  };
}

export type HintInput = {
  name: string;
  local: string;
  address: string;
  method: OrderFulfillmentMethod;
  nameBlurred: boolean;
  phoneBlurred: boolean;
  addressBlurred: boolean;
  submitAttempted: boolean;
};

/** Which "required field" hints are visible. */
export function emptyHints(h: HintInput): {
  name: boolean;
  phone: boolean;
  address: boolean;
} {
  return {
    name: (h.nameBlurred || h.submitAttempted) && h.name.trim() === "",
    phone: (h.phoneBlurred || h.submitAttempted) && h.local.trim() === "",
    address:
      h.method === "delivery" &&
      (h.addressBlurred || h.submitAttempted) &&
      h.address.trim() === "",
  };
}

export type SummaryLine = {
  sku: string;
  name: string;
  qty: number;
  option: string;
  lineMajor: number;
};

/** Cart lines priced from the page's price map (orientative: the server recalculates). */
export function summarizeCart(
  items: ReadonlyArray<CartItem>,
  prices: Record<string, number>,
  names: Record<string, string>,
): { lines: SummaryLine[]; totalMinor: number } {
  let totalMinor = 0;
  const lines = items.map((item) => {
    const lineMajor = (prices[item.sku] ?? 0) * item.qty;
    totalMinor += Math.round(lineMajor * 100);
    return {
      sku: item.sku,
      name: names[item.sku] ?? item.sku,
      qty: item.qty,
      option: optionsLabel(item),
      lineMajor,
    };
  });
  return { lines, totalMinor };
}

export type OrderForm = {
  items: CartItem[];
  prices: Map<string, number>;
  buyerName: string;
  buyerPhone: string;
  method: OrderFulfillmentMethod;
  address: string;
  allowed: OrderFulfillmentMethod[];
};

export type OrderPayloadResult =
  | {
      ok: true;
      payload: TelegramOpsCheckoutStorageOrder;
      code: string;
      buyerName: string;
    }
  | { ok: false; error: string };

/** The JSON body POSTed to the order Worker. */
export function buildOrderPayload(form: OrderForm): OrderPayloadResult {
  const built = buildTelegramOpsCheckoutOrder({
    items: form.items,
    priceMajorBySku: form.prices,
    buyerName: form.buyerName,
    buyerPhone: form.buyerPhone,
    fulfillmentMethod: form.method,
    deliveryAddress: form.method === "delivery" ? form.address : null,
    allowedFulfillment: form.allowed,
    currency: STORE_CURRENCY,
  });
  if (!built.ok) return { ok: false, error: built.error };
  return {
    ok: true,
    payload: built.storage,
    code: built.telegram.code,
    buyerName: built.telegram.buyerName,
  };
}

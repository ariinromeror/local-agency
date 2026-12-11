/**
 * Fulfilment methods and the buyer-name / delivery-address rules shared by the storefront and the order Worker. Split from order.ts (audit AR-07).
 */

/** Tenant-level options (matches tenants.fulfillment_methods). */
export type TenantFulfillmentMethods = "pickup" | "delivery" | "both";

/** Per-order choice (orders.fulfillment_method). */
export const ORDER_FULFILLMENT_METHODS = ["pickup", "delivery"] as const;
export type OrderFulfillmentMethod = (typeof ORDER_FULFILLMENT_METHODS)[number];

export const BUYER_NAME_HINT = "Escribe tu nombre (2 a 60 letras)" as const;
export const DELIVERY_ADDRESS_HINT =
  "Escribe tu dirección completa: calle, número y casa o apartamento" as const;
const FULFILLMENT_HINT = "Elige recogida o domicilio" as const;

const HTML_LIKE = /[<>]|&\s*#|javascript:/i;

export type TextFieldValidation =
  { valid: true; value: string } | { valid: false; error: string };

/**
 * Buyer name: 2–60 chars after trim, no HTML-like content.
 */
export function validateBuyerName(raw: string): TextFieldValidation {
  const value = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (value.length < 2 || value.length > 60) {
    return { valid: false, error: BUYER_NAME_HINT };
  }
  if (HTML_LIKE.test(value)) {
    return { valid: false, error: BUYER_NAME_HINT };
  }
  return { valid: true, value };
}

/**
 * Delivery address: calle + número, no HTML. Requires letters and a digit.
 */
export function validateDeliveryAddress(raw: string): TextFieldValidation {
  const value = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (value.length < 5 || value.length > 200) {
    return { valid: false, error: DELIVERY_ADDRESS_HINT };
  }
  if (HTML_LIKE.test(value)) {
    return { valid: false, error: DELIVERY_ADDRESS_HINT };
  }
  if (!/\p{L}/u.test(value) || !/\d/.test(value)) {
    return { valid: false, error: DELIVERY_ADDRESS_HINT };
  }
  return { valid: true, value };
}

/**
 * Resolve PUBLIC_FULFILLMENT_METHODS (tenant). Invalid/missing → both.
 */
export function resolveFulfillmentMethods(raw: string | undefined | null): {
  tenant: TenantFulfillmentMethods;
  choices: OrderFulfillmentMethod[];
  warning: string | null;
} {
  const value = raw == null ? "" : String(raw).trim();
  if (value === "pickup") {
    return { tenant: "pickup", choices: ["pickup"], warning: null };
  }
  if (value === "delivery") {
    return { tenant: "delivery", choices: ["delivery"], warning: null };
  }
  if (value === "both") {
    return {
      tenant: "both",
      choices: ["pickup", "delivery"],
      warning: null,
    };
  }
  if (value === "") {
    return {
      tenant: "both",
      choices: ["pickup", "delivery"],
      warning: "PUBLIC_FULFILLMENT_METHODS missing; using both",
    };
  }
  return {
    tenant: "both",
    choices: ["pickup", "delivery"],
    warning: `PUBLIC_FULFILLMENT_METHODS="${value}" invalid; using both`,
  };
}

export type OrderFulfillmentInput = {
  method: string;
  address?: string | null;
  /** Allowed choices for this tenant build. */
  allowed: ReadonlyArray<OrderFulfillmentMethod>;
};

export type OrderFulfillmentValidation =
  | {
      valid: true;
      method: OrderFulfillmentMethod;
      address: string | null;
    }
  | { valid: false; error: string };

/**
 * Validate order fulfillment vs tenant allow-list and address rules (ADR-011).
 */
export function validateOrderFulfillment(
  input: OrderFulfillmentInput,
): OrderFulfillmentValidation {
  const method = String(input.method ?? "").trim();
  if (method !== "pickup" && method !== "delivery") {
    return { valid: false, error: FULFILLMENT_HINT };
  }
  if (!input.allowed.includes(method)) {
    return { valid: false, error: FULFILLMENT_HINT };
  }
  if (method === "pickup") {
    const raw = input.address;
    if (raw != null && String(raw).trim() !== "") {
      return {
        valid: false,
        error: "La recogida no lleva dirección",
      };
    }
    return { valid: true, method: "pickup", address: null };
  }
  const addr = validateDeliveryAddress(String(input.address ?? ""));
  if (!addr.valid) {
    return { valid: false, error: addr.error };
  }
  return { valid: true, method: "delivery", address: addr.value };
}

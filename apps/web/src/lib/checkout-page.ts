/**
 * DOM wiring of /checkout. The rules live in checkout-client.ts (pure, tested);
 * this file only reads the page, calls them and paints the result.
 * Moved out of checkout.astro (audit AR-07).
 */
import {
  clearCart,
  loadCart,
  validateBuyerName,
  composeBuyerPhone,
  type OrderFulfillmentMethod,
} from "./cart";
import {
  CLOSED_MSG,
  UNAVAILABLE_MSG,
  buildOrderPayload,
  emptyHints,
  evaluateForm,
  formatMoney,
  isSubmitUrlOk,
  submitErrorMessage,
  summarizeCart,
} from "./checkout-client";
import { escapeHtml } from "./escape-html";
import {
  applyOverlay,
  subscribeLiveCatalog,
  type LiveCatalogPayload,
} from "./live-catalog";
import { TURNSTILE_SCRIPT_URL, withTurnstileToken } from "./turnstile-client";

const root = document.getElementById("checkout-root");
if (!root) throw new Error("checkout-root missing");

const prices = JSON.parse(root.dataset.prices || "{}") as Record<
  string,
  number
>;
const names = JSON.parse(root.dataset.names || "{}") as Record<string, string>;
let priceMap = new Map(Object.entries(prices));
let liveCatalog: LiveCatalogPayload | null = null;
const allowed = JSON.parse(
  root.dataset.fulfillmentChoices || '["pickup","delivery"]',
) as OrderFulfillmentMethod[];
const defaultMethod = (root.dataset.defaultMethod ||
  allowed[0] ||
  "pickup") as OrderFulfillmentMethod;

// DEV-only: ?fulfillment=pickup|delivery|both to exercise tenant modes locally.
let effectiveAllowed = allowed;
if (import.meta.env.DEV) {
  const q = new URLSearchParams(window.location.search).get("fulfillment");
  if (q === "pickup") effectiveAllowed = ["pickup"];
  else if (q === "delivery") effectiveAllowed = ["delivery"];
  else if (q === "both") effectiveAllowed = ["pickup", "delivery"];
}

const introEl = document.getElementById("checkout-intro");
const emptyEl = document.getElementById("checkout-empty");
const filledEl = document.getElementById("checkout-filled");
const successEl = document.getElementById("checkout-success");
const successCodeEl = document.getElementById("checkout-success-code");
const successThanksEl = document.getElementById("checkout-success-thanks");
const linesEl = document.getElementById("checkout-lines");
const totalEl = document.getElementById("checkout-total");
const nameEl = document.getElementById(
  "checkout-name",
) as HTMLInputElement | null;
const addressWrap = document.getElementById("checkout-address-wrap");
const addressEl = document.getElementById(
  "checkout-address",
) as HTMLInputElement | null;
const dialEl = document.getElementById(
  "checkout-dial",
) as HTMLSelectElement | null;
const localEl = document.getElementById(
  "checkout-local",
) as HTMLInputElement | null;
const consentEl = document.getElementById(
  "checkout-consent",
) as HTMLInputElement | null;
const errorEl = document.getElementById("checkout-form-error");
const submitEl = document.getElementById(
  "checkout-submit",
) as HTMLButtonElement | null;
const submitBlockerEl = document.getElementById(
  "checkout-submit-blocker",
) as HTMLButtonElement | null;
const nameEmptyEl = document.getElementById("checkout-name-empty");
const phoneEmptyEl = document.getElementById("checkout-phone-empty");
const addressEmptyEl = document.getElementById("checkout-address-empty");
const methodRadios = () =>
  Array.from(
    document.querySelectorAll<HTMLInputElement>("input.checkout-method"),
  );

/** Page memory only — never localStorage / never logged. */
let buyerPhoneDigits: string | null = null;
let buyerName: string | null = null;
let orderCompleted = false;
let submitInFlight = false;
let nameBlurred = false;
let phoneBlurred = false;
let addressBlurred = false;
let submitAttempted = false;

function showFormError(message: string) {
  if (!errorEl) return;
  errorEl.textContent = message;
  errorEl.classList.remove("hidden");
  // El aviso queda junto al botón; si el comprador está más abajo o más arriba, se le acerca.
  errorEl.scrollIntoView({ block: "center", behavior: "smooth" });
}

// Turnstile (antirrobot). Solo si el build trae PUBLIC_TURNSTILE_SITE_KEY.
type TurnstileApi = {
  render: (
    el: HTMLElement,
    opts: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
};
const turnstileBox = document.getElementById("turnstile-box");
let turnstileToken: string | null = null;
let turnstileWidgetId: string | undefined;
const turnstileApi = () =>
  (window as unknown as { turnstile?: TurnstileApi }).turnstile;
if (turnstileBox?.dataset.sitekey) {
  const sitekey = turnstileBox.dataset.sitekey;
  const tsScript = document.createElement("script");
  tsScript.src = TURNSTILE_SCRIPT_URL;
  tsScript.async = true;
  tsScript.onload = () => {
    const api = turnstileApi();
    if (!api) return;
    turnstileWidgetId = api.render(turnstileBox, {
      sitekey,
      callback: (t) => {
        turnstileToken = t;
      },
      "expired-callback": () => {
        turnstileToken = null;
      },
      "error-callback": () => {
        turnstileToken = null;
        showFormError(
          "No pudimos cargar la verificación de seguridad. Recarga la página o prueba con otro navegador.",
        );
      },
    });
  };
  document.head.appendChild(tsScript);
}
/** Un token de Turnstile sirve una sola vez: tras cada intento hay que pedir otro. */
function resetTurnstile() {
  turnstileToken = null;
  const api = turnstileApi();
  if (api && turnstileWidgetId !== undefined) api.reset(turnstileWidgetId);
}

function selectedMethod(): OrderFulfillmentMethod {
  const checked = methodRadios().find((r) => r.checked);
  if (checked?.value === "delivery" || checked?.value === "pickup") {
    return checked.value;
  }
  if (effectiveAllowed.length === 1) return effectiveAllowed[0]!;
  return defaultMethod;
}

function updateEmptyHints() {
  const hints = emptyHints({
    name: nameEl?.value ?? "",
    local: localEl?.value ?? "",
    address: addressEl?.value ?? "",
    method: selectedMethod(),
    nameBlurred,
    phoneBlurred,
    addressBlurred,
    submitAttempted,
  });
  nameEmptyEl?.classList.toggle("hidden", !hints.name);
  phoneEmptyEl?.classList.toggle("hidden", !hints.phone);
  addressEmptyEl?.classList.toggle("hidden", !hints.address);
}

function syncSubmitBlocker() {
  const blocked =
    !orderCompleted && (submitEl?.disabled === true || submitInFlight);
  submitBlockerEl?.classList.toggle("hidden", !blocked);
}

function syncAddressVisibility() {
  const needAddress = selectedMethod() === "delivery";
  addressWrap?.classList.toggle("hidden", !needAddress);
  if (!needAddress && addressEl) addressEl.value = "";
}

function syncValidity() {
  if (orderCompleted) return;
  const result = evaluateForm({
    name: nameEl?.value ?? "",
    method: selectedMethod(),
    address: addressEl?.value ?? "",
    dial: dialEl?.value ?? "",
    local: localEl?.value ?? "",
    consent: consentEl?.checked === true,
    allowed: effectiveAllowed,
    itemCount: loadCart().length,
    storeClosed: submitEl?.dataset.storeClosed === "1",
  });
  buyerName = result.buyerName;
  buyerPhoneDigits = result.buyerPhone;
  if (errorEl) {
    if (result.error) {
      errorEl.textContent = result.error;
      errorEl.classList.remove("hidden");
    } else {
      errorEl.classList.add("hidden");
    }
  }
  if (submitEl) submitEl.disabled = !result.canSubmit;
  updateEmptyHints();
  syncSubmitBlocker();
}

const SUBMIT_LABEL = "Enviar pedido";

function showSuccess(code: string, name: string) {
  orderCompleted = true;
  introEl?.classList.add("hidden");
  emptyEl?.classList.add("hidden");
  filledEl?.classList.add("hidden");
  if (successCodeEl) successCodeEl.textContent = code;
  if (successThanksEl) {
    successThanksEl.textContent = `Gracias, ${name}. Hemos recibido tu pedido.`;
  }
  successEl?.classList.remove("hidden");
}

document
  .getElementById("checkout-success-copy")
  ?.addEventListener("click", async (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    const code = successCodeEl?.textContent ?? "";
    try {
      await navigator.clipboard.writeText(code);
      btn.textContent = "Código copiado";
    } catch {
      btn.textContent = "Selecciona el código y cópialo";
    }
  });

function renderMethodPicker() {
  const methodFieldset = document.getElementById("checkout-method-fieldset");
  const methodFixed = document.getElementById("checkout-method-fixed");
  const methodFixedLabel = document.getElementById(
    "checkout-method-fixed-label",
  );
  const single = effectiveAllowed.length === 1;
  methodFieldset?.classList.toggle("hidden", single);
  methodFixed?.classList.toggle("hidden", !single);
  if (single && methodFixedLabel) {
    methodFixedLabel.textContent =
      effectiveAllowed[0] === "delivery" ? "Domicilio" : "Recogida";
  }
  for (const radio of methodRadios()) {
    const label = radio.closest("label");
    const ok = effectiveAllowed.includes(radio.value as OrderFulfillmentMethod);
    label?.classList.toggle("hidden", !ok);
    if (!ok && radio.checked) radio.checked = false;
    if (single && radio.value === effectiveAllowed[0]) radio.checked = true;
  }
  if (
    !single &&
    methodRadios().every((r) => !r.checked) &&
    effectiveAllowed[0]
  ) {
    const first = methodRadios().find((r) => r.value === effectiveAllowed[0]);
    if (first) first.checked = true;
  }
}

function render() {
  if (orderCompleted) return;
  const items = loadCart();
  const hasItems = items.length > 0;
  emptyEl?.classList.toggle("hidden", hasItems);
  filledEl?.classList.toggle("hidden", !hasItems);
  successEl?.classList.add("hidden");
  introEl?.classList.remove("hidden");

  renderMethodPicker();
  syncAddressVisibility();

  if (!linesEl) return;
  linesEl.replaceChildren();
  const summary = summarizeCart(items, prices, names);
  for (const line of summary.lines) {
    const li = document.createElement("li");
    li.className = "flex justify-between gap-3 py-3 text-[var(--color-ink)]";
    const safeName = escapeHtml(line.name);
    const safeOpt = line.option ? escapeHtml(line.option) : "";
    li.innerHTML = `
      <span>
        <span class="font-medium">${safeName}</span>
        <span class="block text-xs text-[var(--color-ink-soft)]">${line.qty} ${line.qty === 1 ? "unidad" : "unidades"}${safeOpt ? ` · ${safeOpt}` : ""}</span>
      </span>
      <span class="shrink-0 font-semibold">${formatMoney(line.lineMajor)}</span>
    `;
    linesEl.appendChild(li);
  }
  if (totalEl) {
    totalEl.textContent = hasItems
      ? formatMoney(summary.totalMinor / 100)
      : "—";
  }
  syncValidity();
}

nameEl?.addEventListener("input", syncValidity);
nameEl?.addEventListener("blur", () => {
  nameBlurred = true;
  updateEmptyHints();
});
addressEl?.addEventListener("input", syncValidity);
addressEl?.addEventListener("blur", () => {
  addressBlurred = true;
  updateEmptyHints();
});
dialEl?.addEventListener("change", syncValidity);
localEl?.addEventListener("input", syncValidity);
localEl?.addEventListener("blur", () => {
  phoneBlurred = true;
  updateEmptyHints();
});
consentEl?.addEventListener("change", syncValidity);
for (const radio of methodRadios()) {
  radio.addEventListener("change", () => {
    syncAddressVisibility();
    syncValidity();
  });
}

submitBlockerEl?.addEventListener("click", () => {
  if (orderCompleted || submitInFlight) return;
  submitAttempted = true;
  updateEmptyHints();
});

/** First problem that stops the order before anything is sent, or null. */
function blockingProblem(items: ReturnType<typeof loadCart>): string | null {
  if (liveCatalog) {
    const liveBySku = new Map(
      applyOverlay(
        Object.entries(prices).map(([sku, precio]) => ({ sku, precio })),
        liveCatalog,
      ).map((p) => [p.sku, p.disponible]),
    );
    if (items.some((i) => liveBySku.get(i.sku) === false))
      return UNAVAILABLE_MSG;
  }
  if (items.length === 0) return "Tu carrito está vacío";
  if (!consentEl?.checked) return "Debes aceptar el contacto por WhatsApp";
  if (!buyerName) {
    const nr = validateBuyerName(nameEl?.value ?? "");
    return nr.valid ? "Escribe tu nombre" : nr.error;
  }
  if (!buyerPhoneDigits) {
    const phone = composeBuyerPhone(dialEl?.value ?? "", localEl?.value ?? "");
    return phone.valid ? "Indica tu WhatsApp" : phone.error;
  }
  if (turnstileBox && !turnstileToken) {
    return "Marca la casilla de verificación antes de enviar el pedido.";
  }
  return null;
}

/** POSTs the order. Returns an error message, or null when it was accepted (or no URL is set). */
async function sendOrder(
  payload: object,
  submitUrl: string,
): Promise<string | null> {
  if (!submitUrl) return null;
  try {
    const res = await fetch(submitUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(withTurnstileToken(payload, turnstileToken)),
    });
    if (res.ok) return null;
    resetTurnstile();
    const body = (await res.json().catch(() => ({}))) as { error?: unknown };
    return submitErrorMessage(typeof body.error === "string" ? body.error : "");
  } catch {
    return "No hay conexión con el servidor de pedidos. Revisa e intenta de nuevo.";
  }
}

submitEl?.addEventListener("click", async () => {
  if (orderCompleted || submitInFlight) return;
  if (submitEl.dataset.storeClosed === "1") {
    showFormError(CLOSED_MSG);
    return;
  }
  submitAttempted = true;
  syncValidity();
  const items = loadCart();
  const problem = blockingProblem(items);
  if (problem) {
    showFormError(problem);
    updateEmptyHints();
    return;
  }

  const method = selectedMethod();
  submitInFlight = true;
  submitEl.disabled = true;
  submitEl.textContent = "Enviando…";
  syncSubmitBlocker();

  const built = buildOrderPayload({
    items,
    prices: priceMap,
    buyerName: buyerName!,
    buyerPhone: buyerPhoneDigits!,
    method,
    address: addressEl?.value ?? "",
    allowed: effectiveAllowed,
  });
  if (!built.ok) {
    submitInFlight = false;
    submitEl.textContent = SUBMIT_LABEL;
    syncValidity();
    showFormError(built.error);
    return;
  }

  const submitUrl = String(
    import.meta.env.PUBLIC_ORDER_SUBMIT_URL ?? "",
  ).trim();
  if (import.meta.env.PROD && !isSubmitUrlOk(submitUrl)) {
    submitInFlight = false;
    submitEl.textContent = SUBMIT_LABEL;
    syncValidity();
    showFormError(
      "Los pedidos no están disponibles ahora mismo. Escríbenos por WhatsApp.",
    );
    return;
  }

  const failure = await sendOrder(built.payload, submitUrl);
  if (failure) {
    submitInFlight = false;
    submitEl.textContent = SUBMIT_LABEL;
    syncValidity();
    showFormError(failure);
    return;
  }

  buyerPhoneDigits = null;
  buyerName = null;
  if (nameEl) nameEl.value = "";
  if (addressEl) addressEl.value = "";
  if (localEl) localEl.value = "";
  if (consentEl) consentEl.checked = false;

  clearCart();
  showSuccess(built.code, built.buyerName);
  // Keep submitInFlight true so a second click cannot mint another PED-.
  syncSubmitBlocker();
});

render();

subscribeLiveCatalog((live) => {
  liveCatalog = live;
  const base = Object.entries(prices).map(([sku, precio]) => ({ sku, precio }));
  for (const p of applyOverlay(base, live)) prices[p.sku] = p.precio;
  priceMap = new Map(Object.entries(prices));
  render();
  if (live.closedToday && submitEl && !orderCompleted) {
    submitEl.dataset.storeClosed = "1";
    syncValidity();
    showFormError(CLOSED_MSG);
  }
});

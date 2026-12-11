/**
 * Vista previa de la tienda dentro del CRM (solo en el build con STORE_PREVIEW=1, ver
 * components/StorePreview.astro). Lee de la dirección la paleta, las letras y el acento — solo
 * ids conocidos — y los aplica con las mismas variables CSS que la tienda real. Nunca envía un
 * pedido.
 */
import { lookCssVars, resolveLook } from "@local-saas-engine/core/store-looks";
import {
  parsePreviewParams,
  previewQuery,
} from "@local-saas-engine/core/store-preview";
import type { CartItem } from "./cart";

/** El tema de la vista previa: el único que admite paleta, letras y acento. */
const PREVIEW_THEME = "soft-beauty";
/** La marca que pone BaseLayout en `<html>` solo en el build de vista previa. */
const PREVIEW_ATTR = "data-store-preview";
const CART_STORAGE_KEY = "lse.cart.v1";
/** Se pone el pedido de ejemplo una sola vez por pestaña: así nunca se recarga en bucle. */
const SEEDED_FLAG = "lse.preview.cart-seeded";

/** El botón «Enviar pedido» (components/CheckoutSubmit.astro, lib/checkout-page.ts). */
export const CHECKOUT_SUBMIT_ID = "checkout-submit";

export const PREVIEW_SUBMIT_MESSAGE =
  "Esto es una vista previa: el pedido no se envía.";

/** Añade la elección a un enlace interno (`/…`); el resto de enlaces queda igual. */
export function withPreviewQuery(href: string, query: string): string {
  if (query === "" || !href.startsWith("/") || href.startsWith("//")) {
    return href;
  }
  const url = new URL(href, "https://tienda.invalid");
  for (const [key, value] of new URLSearchParams(query)) {
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Pedido de ejemplo: dos productos de `data/preview-catalog.json`. */
export function sampleCart(): CartItem[] {
  return [
    { sku: "ROPA-VES-01", qty: 1, options: { opcion: "M" } },
    { sku: "ROPA-BOL-01", qty: 1, options: { opcion: "S" } },
  ];
}

/** `true` si lo guardado no es una lista con al menos una línea. */
export function cartIsEmpty(raw: string | null): boolean {
  if (!raw) return true;
  try {
    const parsed: unknown = JSON.parse(raw);
    return !Array.isArray(parsed) || parsed.length === 0;
  } catch {
    return true;
  }
}

function isCheckout(pathname: string): boolean {
  return pathname === "/checkout/" || pathname === "/checkout";
}

/** En «pedido» con el carrito vacío: pone el pedido de ejemplo y recarga una vez. */
function seedCheckoutCart(): boolean {
  if (!isCheckout(location.pathname)) return false;
  try {
    if (sessionStorage.getItem(SEEDED_FLAG) === "1") return false;
    if (!cartIsEmpty(localStorage.getItem(CART_STORAGE_KEY))) return false;
    sessionStorage.setItem(SEEDED_FLAG, "1");
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(sampleCart()));
  } catch {
    return false;
  }
  location.reload();
  return true;
}

function showStatus(text: string): void {
  const el = document.getElementById("store-preview-status");
  if (!el) return;
  // Vaciar y volver a escribir: el lector de pantalla lo anuncia aunque el texto se repita.
  el.textContent = "";
  window.setTimeout(() => {
    el.textContent = text;
  }, 30);
}

/** Ni formularios ni el botón «Enviar pedido» llegan a enviar nada. */
function blockSubmits(): void {
  const stop = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    showStatus(PREVIEW_SUBMIT_MESSAGE);
  };
  document.addEventListener("submit", stop, true);
  // El pedido se envía con un botón (type="button"), no con un formulario.
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(`#${CHECKOUT_SUBMIT_ID}`)
      ) {
        stop(event);
      }
    },
    true,
  );
}

function keepChoiceInLinks(query: string): void {
  if (query === "") return;
  const rewrite = (a: HTMLAnchorElement) => {
    const href = a.getAttribute("href");
    if (href) a.setAttribute("href", withPreviewQuery(href, query));
  };
  document.querySelectorAll<HTMLAnchorElement>("a[href]").forEach(rewrite);
  // Enlaces que aparecen después (carrito, fichas): se arreglan al tocarlos.
  document.addEventListener(
    "click",
    (event) => {
      const target = event.target;
      const link =
        target instanceof Element
          ? target.closest<HTMLAnchorElement>("a[href]")
          : null;
      if (link) rewrite(link);
    },
    true,
  );
}

/** Id del aviso de cookies (components/CookieBanner.astro). */
export const COOKIE_BANNER_ID = "cookie-banner";

/** En la vista previa el aviso de cookies tapa el celular: se quita sin guardar ninguna elección. */
export function removeCookieBanner(
  doc: Pick<Document, "getElementById">,
): void {
  doc.getElementById(COOKIE_BANNER_ID)?.remove();
}

export function startStorePreview(): void {
  const root = document.documentElement;
  if (!root.hasAttribute(PREVIEW_ATTR)) return;
  if (seedCheckoutCart()) return;
  const ids = parsePreviewParams(location.search);
  for (const [prop, value] of lookCssVars(resolveLook(PREVIEW_THEME, ids))) {
    root.style.setProperty(prop, value);
  }
  removeCookieBanner(document);
  keepChoiceInLinks(previewQuery(ids));
  blockSubmits();
}

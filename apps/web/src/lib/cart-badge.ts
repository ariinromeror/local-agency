/**
 * Número del carrito en la cabecera (escritorio) y en la barra inferior (celular).
 * Cada enlace al carrito lleva `data-cart-link` y su insignia `data-cart-count`;
 * `watchCartBadges` los mantiene al día cuando el carrito cambia.
 */
import { CART_CHANGED_EVENT, cartCount, loadCart } from "./cart";

/** Etiqueta del enlace al carrito para lectores de pantalla. */
export function cartLinkLabel(count: number): string {
  if (count <= 0) return "Carrito, vacío";
  return `Carrito, ${count} ${count === 1 ? "producto" : "productos"}`;
}

/** Texto de la insignia: el número hasta 99; desde ahí, «99+». */
export function cartBadgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** Pinta el número y la etiqueta en todos los enlaces al carrito de la página. */
function syncCartBadges(root: ParentNode = document): void {
  const count = cartCount(loadCart());
  for (const badge of root.querySelectorAll<HTMLElement>("[data-cart-count]")) {
    badge.textContent = cartBadgeText(count);
    badge.hidden = count === 0;
  }
  for (const link of root.querySelectorAll<HTMLElement>("[data-cart-link]")) {
    link.setAttribute("aria-label", cartLinkLabel(count));
  }
}

/** Pinta ahora y cada vez que el carrito cambie (también desde otra pestaña). */
export function watchCartBadges(): void {
  const sync = () => syncCartBadges();
  sync();
  window.addEventListener(CART_CHANGED_EVENT, sync);
  window.addEventListener("storage", sync);
  window.addEventListener("pageshow", sync);
}

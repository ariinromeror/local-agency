/**
 * Qué se muestra para comprar un producto según su disponibilidad.
 * Un producto agotado nunca ofrece el botón de compra.
 */
export function purchaseControl(disponible: boolean): {
  showBuyButton: boolean;
  badge: "Agotado" | null;
} {
  return disponible
    ? { showBuyButton: true, badge: null }
    : { showBuyButton: false, badge: "Agotado" };
}

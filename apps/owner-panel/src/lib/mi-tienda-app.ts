import { initShareCard } from "./share-card";
import { loadMe } from "./shell";

/** Pantalla Mi tienda: enlace público y QR. Reutiliza `initShareCard()`; el negocio sale de `/me`. */
export async function initMiTienda(): Promise<void> {
  const card = initShareCard();
  try {
    card.show(await loadMe());
  } catch {
    // El marco (`initShell`) ya muestra el error o lleva a /entrar; aquí no se añade otro aviso.
  }
}

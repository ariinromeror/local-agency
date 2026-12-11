type BadgeApi = {
  setAppBadge?: (count: number) => Promise<void>;
  clearAppBadge?: () => Promise<void>;
};

/**
 * Pone en el ícono de la app instalada cuántos pedidos nuevos hay (o lo limpia si no hay).
 * Donde el navegador no tiene esa función, o falla, no hace nada: es un extra.
 */
export async function syncBadge(
  count: number,
  api: BadgeApi = navigator as unknown as BadgeApi,
): Promise<void> {
  const n = Number.isInteger(count) && count > 0 ? count : 0;
  try {
    if (n > 0) await api.setAppBadge?.(n);
    else await api.clearAppBadge?.();
  } catch {
    /* el número del ícono nunca debe romper la pantalla */
  }
}

/** Borrado de lo guardado en el móvil (aparte para que `session` no dependa de la red). */

export const CACHE_PREFIX = "panel-cache:v1:";

/** Borra todo lo guardado (al salir de la cuenta). Solo toca claves del panel. */
export function clearReadCache(
  storage: Storage | null = typeof localStorage === "undefined"
    ? null
    : localStorage,
): void {
  if (!storage) return;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(CACHE_PREFIX)) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
}

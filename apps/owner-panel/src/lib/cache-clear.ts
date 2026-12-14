/** Borrado de lo guardado en el móvil (aparte para que `session` no dependa de la red). */

export const CACHE_PREFIX = "panel-cache:v1:";
/** Borrador de la lista de la compra (también es de la cuenta y debe irse al salir). */
export const DRAFT_PREFIX = "shopping-draft:v1:";

let exitCount = 0;
/** Sube cada vez que se sale de la cuenta: sirve para ignorar respuestas que llegan tarde. */
export function currentExitCount(): number {
  return exitCount;
}

/** Borra todo lo guardado (al salir de la cuenta). Solo toca claves del panel (lecturas y borrador de la compra). */
export function clearReadCache(
  storage: Storage | null = typeof localStorage === "undefined"
    ? null
    : localStorage,
): void {
  exitCount++;
  if (!storage) return;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(CACHE_PREFIX) || k?.startsWith(DRAFT_PREFIX))
      keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
}

/** Essential sell-path verticals (catalog + order). */
export const SELL_PATH_VERTICAL_IDS = [
  "tienda_online",
  "panaderia",
  "cosmetica",
] as const;

export function isSellPathVertical(id: string): boolean {
  return (SELL_PATH_VERTICAL_IDS as readonly string[]).includes(id);
}

/** Catalog rows for the allowlist, in sell-path order. Missing ids are skipped. */
export function orderSellPathVerticals<T extends { id: string }>(
  verticals: T[],
): T[] {
  const found: T[] = [];
  for (const id of SELL_PATH_VERTICAL_IDS) {
    const row = verticals.find((v) => v.id === id);
    if (row) found.push(row);
  }
  return found;
}

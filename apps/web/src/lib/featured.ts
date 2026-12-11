/**
 * Productos para la portada: uno de cada categoría por turnos, en el orden del catálogo,
 * para que se vea variedad (pan, pasteles, bebidas) sin que el negocio tenga que marcar nada.
 */
export function pickFeatured<T extends { categoria: string }>(
  products: readonly T[],
  count: number,
): T[] {
  const byCategory = new Map<string, T[]>();
  for (const product of products) {
    const list = byCategory.get(product.categoria) ?? [];
    list.push(product);
    byCategory.set(product.categoria, list);
  }
  const queues = [...byCategory.values()];
  const picked: T[] = [];
  for (let round = 0; picked.length < count; round += 1) {
    let added = false;
    for (const queue of queues) {
      const next = queue[round];
      if (next && picked.length < count) {
        picked.push(next);
        added = true;
      }
    }
    if (!added) break;
  }
  return picked;
}

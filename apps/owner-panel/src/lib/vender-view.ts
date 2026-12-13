/** Textos de «Vender». Todo puro. */

export type Shortage = { ingredient: string; missing: number };

/** «Paella, Sal y Arroz» con coma y «y» al final. */
function spanishList(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

/** Lo que se lee tras tocar un plato: «Vendido: Paella» o «Vendido. Ojo: falta Arroz». */
export function saleToast(sale: {
  dishName: string;
  shortage: Shortage[];
}): string {
  if (sale.shortage.length === 0) return `Vendido: ${sale.dishName}`;
  return `Vendido. Ojo: falta ${spanishList(sale.shortage.map((s) => s.ingredient))}`;
}

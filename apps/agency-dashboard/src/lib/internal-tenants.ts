/**
 * Negocios de la base que no son clientes y no se pueden borrar: la semilla (`demo-*`)
 * y los dos de las pruebas de aislamiento entre negocios (`prueba-a`, `prueba-b`).
 * La lista del CRM los oculta por defecto para no confundir.
 */
const INTERNAL_SLUGS = new Set(["prueba-a", "prueba-b"]);

export function isInternalTenant(slug: string): boolean {
  return slug.startsWith("demo-") || INTERNAL_SLUGS.has(slug);
}

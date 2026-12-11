/**
 * Texto de un bloque `<script type="application/ld+json">`. `JSON.stringify` solo no basta: el nombre,
 * el lema y la dirección los escribe el dueño, y un `</script>` dentro de ellos cerraría el bloque y
 * dejaría meter HTML propio en la portada. Se escapa `<` como `<`: el JSON significa lo mismo,
 * pero el navegador ya no ve ninguna etiqueta.
 */
export function jsonLdText(data: unknown): string {
  return JSON.stringify(data).replaceAll("<", "\\u003c");
}

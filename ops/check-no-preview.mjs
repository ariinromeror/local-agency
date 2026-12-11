/**
 * Comprueba que una tienda construida (dist) no trae la «vista previa» del CRM: ni la marca
 * del HTML, ni la banda, ni la dirección del proyecto de vista previa. El workflow de publicar
 * lo corre después del build y antes de subirlo.
 *
 * Uso:
 *   node ops/check-no-preview.mjs apps/web/dist            → sale 1 si encuentra la vista previa
 *   node ops/check-no-preview.mjs apps/web/dist --expect   → al revés: sale 1 si NO la encuentra
 *                                                            (lo usa `pnpm build:preview`)
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const MARKERS = [
  "data-store-preview",
  "Vista previa · así se verá la tienda",
  "vista-previa-tiendas",
];

const args = process.argv.slice(2);
const expect = args.includes("--expect");
const dist = args.find((a) => !a.startsWith("--"));

if (!dist || !existsSync(dist) || !statSync(dist).isDirectory()) {
  console.error(
    `[check-no-preview] No encuentro la carpeta del build: ${dist ?? "(falta)"}`,
  );
  process.exit(1);
}

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

const found = [];
for (const file of files(dist)) {
  const text = readFileSync(file, "utf8");
  const marker = MARKERS.find((m) => text.includes(m));
  if (marker) found.push({ file: path.relative(dist, file), marker });
}

if (expect) {
  if (found.length === 0) {
    console.error(
      "[check-no-preview] Este build debía ser la vista previa y no trae su marca: no se publica.",
    );
    process.exit(1);
  }
  console.log(
    `[check-no-preview] Vista previa: marca encontrada en ${found.length} archivo(s).`,
  );
  process.exit(0);
}

if (found.length > 0) {
  for (const { file, marker } of found) {
    console.error(
      `[check-no-preview] ${file} trae la vista previa («${marker}»): una tienda publicada no puede llevarla.`,
    );
  }
  process.exit(1);
}
console.log(
  "[check-no-preview] Bien: la tienda no trae nada de la vista previa.",
);

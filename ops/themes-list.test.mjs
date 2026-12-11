import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEMES } from "../apps/agency-api/src/verticals.ts";

// agency-api valida el tema de un negocio contra THEMES (no puede leer carpetas: es un Worker) y
// el workflow de publicación exige que exista packages/templates/themes/<id>.json. Si las dos
// listas se separan, el CRM ofrecería un tema que luego no se puede publicar (o al revés).
const THEMES_DIR = fileURLToPath(
  new URL("../packages/templates/themes/", import.meta.url),
);
const files = readdirSync(THEMES_DIR)
  .filter((name) => name.endsWith(".json"))
  .sort();
const idsOnDisk = files.map((name) => name.replace(/\.json$/, ""));

describe("lista de temas de agency-api", () => {
  it("tiene exactamente los temas que existen en packages/templates/themes", () => {
    expect(THEMES.map((t) => t.id).sort()).toEqual(idsOnDisk);
  });

  it("el campo id de cada archivo de tema es su nombre de archivo", () => {
    const ids = files.map(
      (name) => JSON.parse(readFileSync(`${THEMES_DIR}${name}`, "utf8")).id,
    );
    expect(ids).toEqual(idsOnDisk);
  });
});

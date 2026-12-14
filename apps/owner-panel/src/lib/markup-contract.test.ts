import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Contrato entre el HTML de las pantallas y la lógica de `src/lib`.
 *
 * El rediseño cambia clases y estructura visual, pero la lógica busca elementos por `id` y por
 * `data-*`. Estas pruebas leen los archivos como texto y avisan si un rediseño borra algo que la
 * lógica necesita. No arrancan el navegador.
 */

const read = (relative: string): string =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

/** Todos los `id="…"` de un HTML. */
function idsInMarkup(html: string): Set<string> {
  return new Set([...html.matchAll(/\bid="([^"{}]+)"/g)].map((m) => m[1]!));
}

/** Los `id` que el código busca: `byId("x")`, `input("x")`, `getElementById("x")` y los mapas de campos. */
function idsUsedByLogic(ts: string): Set<string> {
  const found = new Set<string>();
  const calls = /\b(?:byId|input|getElementById)(?:<[^>()]*>)?\(\s*"([\w-]+)"/g;
  for (const m of ts.matchAll(calls)) found.add(m[1]!);
  const mapped = /"((?:f|s|push)-[a-z0-9-]+)"/g;
  for (const m of ts.matchAll(mapped)) found.add(m[1]!);
  return found;
}

function missingIds(used: Set<string>, markup: Set<string>): string[] {
  return [...used].filter((id) => !markup.has(id)).sort();
}

/** Etiqueta (`select`, `form`, `dialog`…) del elemento con ese `id`; null si no está. */
function tagOf(html: string, id: string): string | null {
  const found = new RegExp(`<([a-zA-Z][\\w-]*)\\b[^>]*\\bid="${id}"`).exec(
    html,
  );
  return found ? found[1]!.toLowerCase() : null;
}

/** Clases escritas a mano del elemento con ese `id`; null si no está o si la clase es dinámica. */
function classTokens(html: string, id: string): string[] | null {
  const open = new RegExp(`<[a-zA-Z][\\w-]*\\b[^>]*\\bid="${id}"[^>]*>`).exec(
    html,
  );
  if (!open) return null;
  const klass = /\bclass="([^"]*)"/.exec(open[0]);
  return klass ? klass[1]!.split(/\s+/).filter(Boolean) : null;
}

/** Módulos de `src/lib` que alcanza un código siguiendo sus `import` relativos. */
function logicModules(entrySources: string[]): string[] {
  const seen = new Set<string>();
  const queue = entrySources.flatMap(importedLibNames);
  while (queue.length > 0) {
    const name = queue.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    queue.push(...importedLibNames(read(`./${name}.ts`)));
  }
  return [...seen].sort();
}

function importedLibNames(source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(
    /(?:from|import)\s*["'](?:\.\.\/lib\/|\.\/)([\w-]+)["']/g,
  ))
    names.push(m[1]!);
  return names;
}

describe("ayudantes del contrato", () => {
  it("idsInMarkup lee todos los id", () => {
    expect(idsInMarkup('<p id="a"></p>\n<input\n  id="b" />')).toEqual(
      new Set(["a", "b"]),
    );
  });

  it("idsUsedByLogic lee byId, input, getElementById y los mapas de campos", () => {
    const ts = `
      const a = byId<HTMLInputElement>("email");
      const b = input("f-name");
      const c = document.getElementById("login-error");
      const FIELD_IDS = { name: "s-name", push: "push-enable" };
    `;
    expect(idsUsedByLogic(ts)).toEqual(
      new Set(["email", "f-name", "login-error", "s-name", "push-enable"]),
    );
  });

  it("missingIds avisa del id que falta", () => {
    const used = new Set(["a", "f-x", "b"]);
    expect(missingIds(used, new Set(["a", "b"]))).toEqual(["f-x"]);
    expect(missingIds(used, new Set(["a", "b", "f-x"]))).toEqual([]);
  });

  it("tagOf y classTokens leen la etiqueta y las clases", () => {
    const html = '<form id="x" class="mt-6 hidden flex-col"><p id="y"></p>';
    expect(tagOf(html, "x")).toBe("form");
    expect(tagOf(html, "z")).toBeNull();
    expect(classTokens(html, "x")).toContain("hidden");
    expect(classTokens(html, "y")).toBeNull();
  });
});

const PAGE_FILES = [
  "index",
  "pedidos",
  "catalogo",
  "ventas",
  "vender",
  "platos",
  "compras",
  "ingredientes",
  "gastos",
  "reservas",
  "mi-tienda",
  "publicar",
  "ajustes",
  "entrar",
] as const;

const LAYOUT = read("../layouts/PanelLayout.astro");
const BANDS = read("../components/StatusBands.astro");

describe("cada pantalla conserva los id que su lógica busca", () => {
  for (const name of PAGE_FILES) {
    it(`/${name === "index" ? "" : name}`, () => {
      const page = read(`../pages/${name}.astro`);
      const usesLayout = page.includes("<PanelLayout");
      const usesBands = page.includes("<StatusBands");

      const sources = [page];
      let markup = page;
      if (usesLayout) {
        sources.push(LAYOUT);
        markup += LAYOUT;
      }
      if (usesBands) markup += BANDS;
      // Otros componentes de la pantalla (p. ej. ShareCard): su HTML también cuenta.
      for (const m of page.matchAll(/components\/(\w+)\.astro/g)) {
        if (m[1] !== "StatusBands")
          markup += read(`../components/${m[1]}.astro`);
      }

      // `panel-common` busca los id de las bandas de estado: solo cuenta si la pantalla las incluye
      // (Mi tienda usa su función `byId` y nada más).
      const modules = logicModules(sources).filter(
        (module) => usesBands || module !== "panel-common",
      );
      expect(modules.length).toBeGreaterThan(0);
      const used = new Set<string>();
      for (const module of modules) {
        for (const id of idsUsedByLogic(read(`./${module}.ts`))) used.add(id);
      }

      expect(used.size).toBeGreaterThan(0);
      expect(missingIds(used, idsInMarkup(markup))).toEqual([]);
    });
  }
});

describe("el marco y las pantallas conservan los atributos de la lógica", () => {
  it("el marco lleva data-signout y data-store-name en el menú fijo y en el cajón, y la caja de error", () => {
    expect(LAYOUT.match(/\bdata-signout\b/g)).toHaveLength(2);
    expect(LAYOUT.match(/\bdata-store-name\b/g)).toHaveLength(3);
    expect(idsInMarkup(LAYOUT).has("shell-error")).toBe(true);
  });

  it("el marco lleva el cajón del menú: botón, diálogo, cierre, salto y contenido", () => {
    const ids = idsInMarkup(LAYOUT);
    for (const id of [
      "nav-open",
      "nav-drawer",
      "nav-close",
      "skip-link",
      "main-content",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    expect(tagOf(LAYOUT, "nav-drawer")).toBe("dialog");
    expect(tagOf(LAYOUT, "nav-open")).toBe("button");
    expect(tagOf(LAYOUT, "nav-close")).toBe("button");
    const open = /<button[^>]*\bid="nav-open"[^>]*>/.exec(LAYOUT)![0];
    expect(open).toContain('aria-controls="nav-drawer"');
    expect(open).toContain("aria-expanded");
  });

  it("ya no hay barra inferior ni la sección «Tu cuenta» de Ajustes", () => {
    expect(LAYOUT).not.toContain("Tu cuenta");
    expect(LAYOUT).not.toMatch(/fixed inset-x-0 bottom-0/);
  });

  it("Inicio ya no tiene la tarjeta de compartir (vive en Mi tienda) ni su lógica", () => {
    const inicio = read("../pages/index.astro");
    expect(
      [...idsInMarkup(inicio)].filter((id) => id.startsWith("share-")),
    ).toEqual([]);
    expect(read("./home-app.ts")).not.toMatch(
      /share-card|initShareCard|shareCard/,
    );
    const tienda =
      read("../pages/mi-tienda.astro") + read("../components/ShareCard.astro");
    for (const id of [
      "share-card",
      "share-copy",
      "share-native",
      "share-download",
      "share-qr",
      "share-url",
      "share-status",
      "share-empty",
      "share-body",
    ]) {
      expect(idsInMarkup(tienda).has(id), id).toBe(true);
    }
  });

  it("el punto de «Publicar» está en la cabecera y en el menú (que se pinta en el menú fijo y en el cajón)", () => {
    const menu = read("../components/NavMenu.astro");
    expect(LAYOUT.match(/\bdata-publish-dot\b/g)).toHaveLength(1);
    expect(menu.match(/\bdata-publish-dot\b/g)).toHaveLength(1);
    // Solo aparece al calcularlo `publish-dot.ts`: empieza oculto.
    expect(LAYOUT).toMatch(/data-publish-dot[^>]*\bhidden\b/);
    expect(menu).toMatch(/data-publish-dot[^>]*\bhidden\b/);
  });

  it("el grupo de un solo rubro sale escondido y el marco lo muestra según /me", () => {
    const menu = read("../components/NavMenu.astro");
    expect(menu).toMatch(/hidden=\{group\.onlyVertical !== undefined\}/);
    expect(menu).toContain("data-only-vertical={group.onlyVertical}");
    expect(read("./shell.ts")).toContain("me.tenant.vertical");
  });

  it("Publicar lleva los id de su pantalla", () => {
    const page = read("../pages/publicar.astro");
    const ids = idsInMarkup(page);
    for (const id of [
      "pub-status",
      "pub-title",
      "pub-detail",
      "pub-action",
      "pub-sent",
      "pub-error",
      "pub-view-store",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    expect(tagOf(page, "pub-action")).toBe("button");
  });

  it("publicar solo se pide desde la sección Publicar: Catálogo ya no tiene botón y Ajustes no manda a Catálogo", () => {
    const catalogo = read("../pages/catalogo.astro");
    const ids = idsInMarkup(catalogo);
    expect(ids.has("cat-publish")).toBe(false);
    expect(ids.has("cat-publish-error")).toBe(false);
    expect(ids.has("cat-publish-state")).toBe(true);
    const catalogLogic = read("./catalog-app.ts");
    expect(catalogLogic).not.toMatch(
      /publishStore|cat-publish"|cat-publish-error/,
    );
    expect(read("./catalog-data.ts")).not.toContain("publishStore");
    expect(read("../pages/ajustes.astro")).not.toMatch(/en Catálogo/);
    expect(read("./settings-app.ts")).not.toMatch(/en Catálogo/);
    const state = read("./publish-state-app.ts");
    expect(state).toContain('"/publicar"');
    expect(state).not.toContain('"/catalogo"');
    // El botón de «Publicar» (única vía de publicación) sí existe.
    expect(idsInMarkup(read("../pages/publicar.astro")).has("pub-action")).toBe(
      true,
    );
    expect(read("./publicar-app.ts")).toContain("publishStore");
  });

  it("ventas lleva un botón por periodo con data-preset", () => {
    const page = read("../pages/ventas.astro");
    for (const preset of ["today", "week", "month", "custom"]) {
      expect(page).toContain(`data-preset="${preset}"`);
    }
  });

  it("el editor de producto ofrece las 6 tallas con casilla", () => {
    const catalogo = read("../pages/catalogo.astro");
    expect(catalogo).toContain('id="f-sizes"');
    expect(catalogo.match(/name="size"/g)?.length).toBe(6);
    // Las cantidades ya no van en cada talla: están en la tablita de colores × tallas.
    expect(catalogo).not.toContain('id="f-size-qty-');
    expect(catalogo).not.toContain('id="f-options"');
    expect(catalogo).not.toContain('id="f-byoption"');
  });

  it("el editor de producto deja escribir tallas propias y verlas como etiquetas", () => {
    const catalogo = read("../pages/catalogo.astro");
    const ids = idsInMarkup(catalogo);
    for (const id of [
      "f-size-from",
      "f-size-to",
      "f-size-range",
      "f-size-input",
      "f-size-add",
      "f-size-msg",
      "f-size-chips",
      "f-size-note",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    // Las tallas viejas ya no tienen su lista aparte: salen como etiquetas, como las demás.
    expect(catalogo).not.toContain('id="f-sizes-legacy"');
  });

  it("el editor de producto tiene los colores y la tablita de cantidades", () => {
    const catalogo = read("../pages/catalogo.astro");
    const ids = idsInMarkup(catalogo);
    for (const id of [
      "f-colors",
      "f-color-chips",
      "f-color-new",
      "f-color-add",
      "f-grid-box",
      "f-grid",
      "f-option-total",
      "f-stock-box",
    ]) {
      expect(ids.has(id), id).toBe(true);
    }
    expect(tagOf(catalogo, "f-color-new")).toBe("input");
    expect(tagOf(catalogo, "f-color-add")).toBe("button");
    // La tablita se desplaza de lado dentro de su caja; la página no.
    expect(classTokens(catalogo, "f-grid-box")).toContain("overflow-x-auto");
  });

  it("las etiquetas que la lógica espera siguen siendo esas", () => {
    const catalogo = read("../pages/catalogo.astro");
    const pedidos = read("../pages/pedidos.astro");
    const ajustes = read("../pages/ajustes.astro");
    const entrar = read("../pages/entrar.astro");
    expect(tagOf(catalogo, "cat-editor")).toBe("dialog");
    expect(tagOf(catalogo, "cat-form")).toBe("form");
    expect(tagOf(ajustes, "set-form")).toBe("form");
    expect(tagOf(entrar, "email-form")).toBe("form");
    expect(tagOf(entrar, "code-form")).toBe("form");
    expect(tagOf(pedidos, "f-q")).toBe("input");
    for (const id of ["f-status", "f-day", "f-sort"]) {
      expect(tagOf(pedidos, id)).toBe("select");
    }
  });

  it("Entrar empieza con el paso del código oculto (login-app alterna `hidden` y `flex`)", () => {
    const entrar = read("../pages/entrar.astro");
    expect(classTokens(entrar, "code-form")).toContain("hidden");
    expect(classTokens(entrar, "email-form")).not.toContain("hidden");
    const logic = read("./login-app.ts");
    expect(logic).toContain('classList.add("hidden")');
    expect(logic).toContain('classList.add("flex")');
  });
});

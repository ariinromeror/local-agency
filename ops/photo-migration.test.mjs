import { describe, expect, it } from "vitest";
import {
  allowedTenants,
  checkPhotoResponse,
  parseArgs,
  planMigration,
  runMigration,
  runVerifyNoLegacy,
} from "./lib/photo-migration.mjs";

const BASE = "https://proj.supabase.co";
const TENANT = "11111111-1111-4111-8111-111111111111";
const OLD_A = `${BASE}/storage/v1/object/public/catalog-photos/${TENANT}/a.jpg`;
const OLD_B = `${BASE}/storage/v1/object/public/catalog-photos/${TENANT}/b.png`;
const R2_URL = `https://media.mimbri.com/${TENANT}/1-abc-800.webp`;

describe("planMigration", () => {
  it("toma solo fotos propias de Supabase, sin repetir, en orden", () => {
    const plan = planMigration(
      [
        { sku: "1", imageUrls: [OLD_A, R2_URL] },
        { sku: "2", imageUrls: [OLD_B, OLD_A] },
        {
          sku: "3",
          imageUrls: [
            "https://otro.com/x.jpg",
            `${BASE}/storage/v1/object/public/catalog-photos/otro-negocio/z.jpg`,
          ],
        },
      ],
      { baseUrl: BASE, tenantId: TENANT },
    );
    expect(plan.map((p) => p.old)).toEqual([OLD_A, OLD_B]);
  });

  it("el nombre nuevo es fijo para la misma foto y distinto entre fotos", () => {
    const opts = { baseUrl: BASE, tenantId: TENANT };
    const rows = [{ sku: "1", imageUrls: [OLD_A, OLD_B] }];
    const one = planMigration(rows, opts);
    const two = planMigration(rows, opts);
    expect(one).toEqual(two);
    expect(one[0].stem).not.toBe(one[1].stem);
    expect(one[0].stem).toMatch(/^[A-Za-z0-9.-]+$/);
  });

  it("ignora lo que ya es de R2 y no falla con listas vacías", () => {
    const opts = { baseUrl: BASE, tenantId: TENANT };
    expect(planMigration([{ sku: "1", imageUrls: [R2_URL] }], opts)).toEqual(
      [],
    );
    expect(planMigration([{ sku: "1", imageUrls: [] }], opts)).toEqual([]);
  });
});

describe("parseArgs", () => {
  it("por defecto solo muestra (dry-run)", () => {
    expect(parseArgs(["--tenant", "carga-prueba"])).toEqual({
      tenant: "carga-prueba",
      mode: "dry-run",
    });
  });

  it.each(["--apply", "--verify", "--rollback", "--dry-run"])(
    "acepta %s",
    (flag) => {
      expect(parseArgs(["--tenant", "boutique-aurora", flag]).mode).toBe(
        flag.slice(2),
      );
    },
  );

  it("se niega con negocios fuera de la lista cerrada o sin negocio", () => {
    expect(() => parseArgs(["--tenant", "demo-tienda", "--apply"])).toThrow(
      /lista cerrada/,
    );
    expect(() => parseArgs(["--tenant", "prueba-a"])).toThrow();
    expect(() => parseArgs(["--apply"])).toThrow(/--tenant/);
    expect(() => parseArgs(["--tenant"])).toThrow();
  });

  it("no mezcla modos", () => {
    expect(() =>
      parseArgs(["--tenant", "carga-prueba", "--apply", "--rollback"]),
    ).toThrow(/un solo modo/);
  });

  it("la lista cerrada son los tres negocios de prueba", () => {
    expect([...allowedTenants]).toEqual([
      "carga-prueba",
      "boutique-aurora",
      "horno-del-barrio",
    ]);
  });
});

describe("checkPhotoResponse", () => {
  const ok = {
    status: 200,
    contentType: "image/webp",
    cacheControl: "public, max-age=31536000, immutable",
  };
  it("sin problemas cuando es 200, webp e immutable", () => {
    expect(checkPhotoResponse(ok)).toEqual([]);
  });
  it("lista cada problema", () => {
    expect(checkPhotoResponse({ ...ok, status: 404 })).toHaveLength(1);
    expect(
      checkPhotoResponse({ ...ok, contentType: "text/html" }),
    ).toHaveLength(1);
    expect(
      checkPhotoResponse({ ...ok, cacheControl: "no-cache" }),
    ).toHaveLength(1);
  });
});

function fakeDeps(initialRows) {
  const state = {
    rows: initialRows.map((r) => ({ ...r, imageUrls: [...r.imageUrls] })),
    map: {},
    mapWrites: 0,
    uploads: [],
    replaced: [],
    logs: [],
  };
  const deps = {
    baseUrl: BASE,
    getTenant: async (slug) => ({ id: TENANT, slug }),
    listPhotoRows: async () => state.rows,
    readMap: async () => ({ ...state.map }),
    writeMap: async (m) => {
      state.mapWrites += 1;
      state.map = { ...m };
    },
    processPhoto: async ({ old, stem }) => {
      state.uploads.push(old);
      return `https://media.mimbri.com/${TENANT}/${stem}-800.webp`;
    },
    replace: async (_tenantId, from, to) => {
      state.replaced.push([from, to]);
      let n = 0;
      for (const r of state.rows) {
        if (r.imageUrls.includes(from)) {
          r.imageUrls = r.imageUrls.map((u) => (u === from ? to : u));
          n += 1;
        }
      }
      return n;
    },
    verifyUrl: async () => [],
    log: (line) => state.logs.push(line),
  };
  return { state, deps };
}

describe("runMigration", () => {
  const rows = [
    { sku: "1", imageUrls: [OLD_A] },
    { sku: "2", imageUrls: [OLD_B, OLD_A] },
  ];

  it("--dry-run no escribe nada (ni sube, ni cambia, ni guarda el mapa)", async () => {
    const { state, deps } = fakeDeps(rows);
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "dry-run",
      deps,
    });
    expect(out.planned).toBe(2);
    expect(state.uploads).toEqual([]);
    expect(state.replaced).toEqual([]);
    expect(state.mapWrites).toBe(0);
  });

  it("--apply sube, reemplaza y guarda el mapa viejo → nuevo", async () => {
    const { state, deps } = fakeDeps(rows);
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "apply",
      deps,
    });
    expect(out.migrated).toBe(2);
    expect(Object.keys(state.map).sort()).toEqual([OLD_A, OLD_B].sort());
    expect(
      state.rows.every((r) =>
        r.imageUrls.every((u) => u.startsWith("https://media.mimbri.com/")),
      ),
    ).toBe(true);
  });

  it("--apply repetido no vuelve a subir nada", async () => {
    const { state, deps } = fakeDeps(rows);
    await runMigration({ tenant: "carga-prueba", mode: "apply", deps });
    state.uploads.length = 0;
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "apply",
      deps,
    });
    expect(out.migrated).toBe(0);
    expect(state.uploads).toEqual([]);
  });

  it("--rollback deja las URLs como estaban", async () => {
    const { state, deps } = fakeDeps(rows);
    await runMigration({ tenant: "carga-prueba", mode: "apply", deps });
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "rollback",
      deps,
    });
    expect(out.restored).toBe(2);
    expect(state.rows).toEqual(rows);
  });

  it("--verify revisa cada foto del mapa y cuenta los problemas", async () => {
    const { state, deps } = fakeDeps(rows);
    await runMigration({ tenant: "carga-prueba", mode: "apply", deps });
    deps.verifyUrl = async (url) =>
      url.includes("/") && state.map[OLD_B] === url ? ["falta"] : [];
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "verify",
      deps,
    });
    expect(out.checked).toBe(2);
    expect(out.problems).toBe(1);
  });

  it("se niega con un negocio fuera de la lista, antes de tocar nada", async () => {
    const { state, deps } = fakeDeps(rows);
    await expect(
      runMigration({ tenant: "demo-tienda", mode: "apply", deps }),
    ).rejects.toThrow(/lista cerrada/);
    expect(state.uploads).toEqual([]);
  });
});

describe("parseArgs de la limpieza", () => {
  it("--cleanup-legacy solo lista; --delete es el que borra", () => {
    expect(parseArgs(["--tenant", "carga-prueba", "--cleanup-legacy"])).toEqual(
      { tenant: "carga-prueba", mode: "cleanup-legacy" },
    );
    expect(
      parseArgs(["--tenant", "carga-prueba", "--cleanup-legacy", "--delete"]),
    ).toEqual({ tenant: "carga-prueba", mode: "cleanup-legacy", delete: true });
  });

  it("--delete solo vale con --cleanup-legacy", () => {
    expect(() =>
      parseArgs(["--tenant", "carga-prueba", "--apply", "--delete"]),
    ).toThrow(/--delete/);
  });

  it("--cleanup-legacy sigue la lista cerrada", () => {
    expect(() =>
      parseArgs(["--tenant", "demo-tienda", "--cleanup-legacy", "--delete"]),
    ).toThrow(/lista cerrada/);
  });

  it("--verify-no-legacy no necesita negocio (solo lee)", () => {
    expect(parseArgs(["--verify-no-legacy"])).toEqual({
      tenant: "",
      mode: "verify-no-legacy",
    });
  });
});

describe("runMigration --cleanup-legacy", () => {
  const NEW_A = `https://media.mimbri.com/${TENANT}/m-aaa-800.webp`;
  const NEW_B = `https://media.mimbri.com/${TENANT}/m-bbb-800.webp`;

  function cleanupDeps({ map, rows, problems = [] }) {
    const { state, deps } = fakeDeps(rows);
    state.map = map;
    state.deleted = [];
    deps.verifyUrl = async () => problems;
    deps.deleteLegacy = async (paths) => {
      state.deleted.push(...paths);
      return paths.length;
    };
    return { state, deps };
  }

  it("sin --delete muestra la lista y el total, y no borra nada", async () => {
    const { state, deps } = cleanupDeps({
      map: { [OLD_A]: NEW_A, [OLD_B]: NEW_B },
      rows: [{ sku: "1", imageUrls: [NEW_A, NEW_B] }],
    });
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "cleanup-legacy",
      deps,
    });
    expect(out).toEqual({ candidates: 2, deleted: 0 });
    expect(state.deleted).toEqual([]);
    expect(state.logs.join("\n")).toMatch(/Total: 2/);
  });

  it("con --delete borra solo los originales verificados, por su ruta del bucket", async () => {
    const { state, deps } = cleanupDeps({
      map: { [OLD_A]: NEW_A, [OLD_B]: NEW_B },
      rows: [{ sku: "1", imageUrls: [NEW_A, NEW_B] }],
    });
    const out = await runMigration({
      tenant: "carga-prueba",
      mode: "cleanup-legacy",
      delete: true,
      deps,
    });
    expect(out).toEqual({ candidates: 2, deleted: 2 });
    expect(state.deleted).toEqual([`${TENANT}/a.jpg`, `${TENANT}/b.png`]);
  });

  it("se niega si falta el mapa", async () => {
    const { state, deps } = cleanupDeps({ map: {}, rows: [] });
    await expect(
      runMigration({
        tenant: "carga-prueba",
        mode: "cleanup-legacy",
        delete: true,
        deps,
      }),
    ).rejects.toThrow(/mapa/);
    expect(state.deleted).toEqual([]);
  });

  it("se niega si algún reemplazo no verifica, y no borra ni uno", async () => {
    const { state, deps } = cleanupDeps({
      map: { [OLD_A]: NEW_A },
      rows: [{ sku: "1", imageUrls: [NEW_A] }],
      problems: ["400px respondió 404"],
    });
    await expect(
      runMigration({
        tenant: "carga-prueba",
        mode: "cleanup-legacy",
        delete: true,
        deps,
      }),
    ).rejects.toThrow(/no verifica/);
    expect(state.deleted).toEqual([]);
  });

  it("se niega si un producto todavía usa el original", async () => {
    const { state, deps } = cleanupDeps({
      map: { [OLD_A]: NEW_A },
      rows: [{ sku: "1", imageUrls: [OLD_A] }],
    });
    await expect(
      runMigration({
        tenant: "carga-prueba",
        mode: "cleanup-legacy",
        delete: true,
        deps,
      }),
    ).rejects.toThrow(/todavía/);
    expect(state.deleted).toEqual([]);
  });
});

describe("runVerifyNoLegacy", () => {
  const deps = (rows) => ({
    baseUrl: BASE,
    listAllPhotoRows: async () => rows,
    log: () => undefined,
  });

  it("cuenta las fotos de Supabase que quedan por negocio", async () => {
    const out = await runVerifyNoLegacy({
      deps: deps([
        { tenant: "horno-del-barrio", imageUrls: [OLD_A] },
        { tenant: "boutique-aurora", imageUrls: [R2_URL] },
        { tenant: "otro", imageUrls: [OLD_B, OLD_A, "https://x.com/a.jpg"] },
      ]),
    });
    expect(out).toEqual({
      total: 3,
      tenants: [
        { tenant: "horno-del-barrio", count: 1 },
        { tenant: "otro", count: 2 },
      ],
    });
  });

  it("sin fotos de Supabase da total 0", async () => {
    const out = await runVerifyNoLegacy({
      deps: deps([{ tenant: "a", imageUrls: [R2_URL] }]),
    });
    expect(out).toEqual({ total: 0, tenants: [] });
  });
});

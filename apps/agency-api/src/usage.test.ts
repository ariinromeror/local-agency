import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import {
  bytesToMb,
  createUsageReader,
  isNearLimit,
  USAGE_CACHE_MS,
} from "./usage.js";

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";

afterEach(() => vi.unstubAllGlobals());

function stubRpc(project: { db_bytes: number; storage_bytes: number }) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.includes("/rpc/agency_tenant_usage")) {
        return new Response(
          JSON.stringify([
            {
              tenant_id: T1,
              products: 3,
              photos: 2,
              photo_bytes: 1_572_864,
              data_bytes: 524_288,
            },
            {
              tenant_id: T2,
              products: 0,
              photos: 0,
              photo_bytes: 0,
              data_bytes: 0,
            },
          ]),
          { status: 200 },
        );
      }
      if (u.includes("/rpc/agency_project_usage")) {
        return new Response(JSON.stringify(project), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    }),
  );
  return calls;
}

describe("bytesToMb", () => {
  it("convierte con un decimal", () => {
    expect(bytesToMb(1_572_864)).toBe(1.5);
    expect(bytesToMb(0)).toBe(0);
    expect(bytesToMb(104_857)).toBe(0.1);
  });
});

describe("isNearLimit", () => {
  it("79 % no avisa y 80 % sí", () => {
    expect(isNearLimit(79, 100)).toBe(false);
    expect(isNearLimit(80, 100)).toBe(true);
    expect(isNearLimit(100, 100)).toBe(true);
  });
  it("sin límite nunca avisa", () => {
    expect(isNearLimit(9999, null)).toBe(false);
  });
});

describe("createUsageReader", () => {
  const MB = 1024 * 1024;

  it("da la forma de UsageView con MB y los límites del entorno", async () => {
    stubRpc({ db_bytes: 24 * MB, storage_bytes: 100 * MB });
    const read = createUsageReader();
    const view = await read({
      ...fakeEnv,
      SUPABASE_PLAN_DB_MB: "500",
      SUPABASE_PLAN_STORAGE_MB: "1024",
    });
    expect(view.tenants).toEqual([
      { tenant_id: T1, products: 3, photos: 2, photo_mb: 1.5, data_mb: 0.5 },
      { tenant_id: T2, products: 0, photos: 0, photo_mb: 0, data_mb: 0 },
    ]);
    expect(view.project).toEqual({
      db_mb: 24,
      storage_mb: 100,
      db_limit_mb: 500,
      storage_limit_mb: 1024,
      media_mb: null,
      media_limit_mb: null,
      warn: false,
    });
  });

  it("warn = true cuando la base o el almacenamiento llegan al 80 %", async () => {
    stubRpc({ db_bytes: 10 * MB, storage_bytes: 820 * MB });
    const view = await createUsageReader()({
      ...fakeEnv,
      SUPABASE_PLAN_DB_MB: "500",
      SUPABASE_PLAN_STORAGE_MB: "1000",
    });
    expect(view.project.warn).toBe(true);
  });

  it("sin límites en el entorno: null y warn = false", async () => {
    stubRpc({ db_bytes: 999 * MB, storage_bytes: 999 * MB });
    const view = await createUsageReader()(fakeEnv);
    expect(view.project.db_limit_mb).toBeNull();
    expect(view.project.storage_limit_mb).toBeNull();
    expect(view.project.warn).toBe(false);
  });

  it("límites mal escritos o no positivos se tratan como sin límite", async () => {
    stubRpc({ db_bytes: 999 * MB, storage_bytes: 999 * MB });
    const view = await createUsageReader()({
      ...fakeEnv,
      SUPABASE_PLAN_DB_MB: "mucho",
      SUPABASE_PLAN_STORAGE_MB: "0",
    });
    expect(view.project.db_limit_mb).toBeNull();
    expect(view.project.storage_limit_mb).toBeNull();
  });

  it("dos llamadas en 60 s hacen UNA consulta; a los 61 s, otra", async () => {
    const calls = stubRpc({ db_bytes: MB, storage_bytes: MB });
    let t = 1_000_000;
    const read = createUsageReader(() => t);
    await read(fakeEnv);
    expect(calls).toHaveLength(2); // una por cada función SQL
    t += USAGE_CACHE_MS - 1_000;
    await read(fakeEnv);
    expect(calls).toHaveLength(2);
    t += 2_000; // 61 s desde la primera
    await read(fakeEnv);
    expect(calls).toHaveLength(4);
  });

  it("si Supabase falla no se guarda en caché y el error no filtra detalles", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("secreto interno", { status: 500 })),
    );
    const read = createUsageReader();
    await expect(read(fakeEnv)).rejects.toThrow(/usage failed \(500\)/);
    const calls = stubRpc({ db_bytes: MB, storage_bytes: MB });
    await read(fakeEnv);
    expect(calls).toHaveLength(2);
  });
});

describe("createUsageReader con R2", () => {
  const MB = 1024 * 1024;
  /** Fake R2 que reparte la lista en páginas de 2 con cursor, como el real. */
  function fakeBucket(objects: { key: string; size: number }[]) {
    const lists: { prefix?: string; cursor?: string }[] = [];
    const bucket = {
      list: async (o: { prefix?: string; cursor?: string }) => {
        lists.push(o);
        const start = o.cursor ? Number(o.cursor) : 0;
        const page = objects.slice(start, start + 2);
        const end = start + page.length;
        return end < objects.length
          ? { objects: page, truncated: true, cursor: String(end) }
          : { objects: page, truncated: false };
      },
    };
    return { bucket, lists };
  }
  const envWith = (
    bucket: unknown,
    extra: Record<string, string> = {},
  ): typeof fakeEnv =>
    ({ ...fakeEnv, MEDIA: bucket, ...extra }) as unknown as typeof fakeEnv;

  it("suma lo de R2 de cada negocio a su peso y deja el total del proyecto", async () => {
    stubRpc({ db_bytes: MB, storage_bytes: MB });
    const { bucket } = fakeBucket([
      { key: `${T1}/1-a-400.webp`, size: 1 * MB },
      { key: `${T1}/1-a-800.webp`, size: 2 * MB },
      { key: `${T1}/1-a-1600.webp`, size: 3 * MB },
      { key: `${T2}/2-b-800.jpg`, size: 4 * MB },
      { key: "otro-negocio/1-a-800.jpg", size: 10 * MB },
    ]);
    const view = await createUsageReader()(
      envWith(bucket, { MEDIA_PLAN_MB: "10240" }),
    );
    expect(view.tenants.map((t) => t.photo_mb)).toEqual([7.5, 4]);
    expect(view.project.media_mb).toBe(20);
    expect(view.project.media_limit_mb).toBe(10240);
    expect(view.project.warn).toBe(false);
  });

  it("R2 lleno no enciende el aviso de Supabase (la línea de R2 ya muestra su porcentaje)", async () => {
    stubRpc({ db_bytes: MB, storage_bytes: MB });
    const { bucket } = fakeBucket([{ key: `${T1}/a-800.jpg`, size: 90 * MB }]);
    const view = await createUsageReader()(
      envWith(bucket, { MEDIA_PLAN_MB: "100" }),
    );
    expect(view.project.warn).toBe(false);
    expect(view.project.media_mb).toBe(90);
  });

  it("la caché de 60 s también cubre la lista de R2", async () => {
    stubRpc({ db_bytes: MB, storage_bytes: MB });
    const { bucket, lists } = fakeBucket([
      { key: `${T1}/a-800.jpg`, size: MB },
    ]);
    let t = 1_000_000;
    const read = createUsageReader(() => t);
    await read(envWith(bucket));
    await read(envWith(bucket));
    expect(lists).toHaveLength(1);
    t += USAGE_CACHE_MS + 1;
    await read(envWith(bucket));
    expect(lists).toHaveLength(2);
  });

  it("si R2 falla, el peso de Supabase se muestra igual y R2 queda sin dato", async () => {
    stubRpc({ db_bytes: MB, storage_bytes: MB });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const bucket = {
      list: async () => {
        throw new Error("boom");
      },
    };
    const view = await createUsageReader()(envWith(bucket));
    expect(view.tenants[0]?.photo_mb).toBe(1.5);
    expect(view.project.media_mb).toBeNull();
    expect(log).toHaveBeenCalledWith("[agency-api]", "usage_r2_failed");
  });
});

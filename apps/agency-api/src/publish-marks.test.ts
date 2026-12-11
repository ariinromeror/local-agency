import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import {
  claimStartedMark,
  clearStartedMark,
  listPublishMarks,
  readPublishMarks,
} from "./publish-marks.js";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(body), { status });
    }),
  );
  return calls;
}

describe("readPublishMarks", () => {
  it("lee las dos marcas del negocio", async () => {
    const calls = stubFetch(200, [
      { panel_changed_at: "a", publish_started_at: "b" },
    ]);
    expect(await readPublishMarks(fakeEnv, "t1")).toEqual({
      panel_changed_at: "a",
      publish_started_at: "b",
    });
    expect(calls[0]!.url).toContain("/rest/v1/tenants?id=eq.t1");
    expect(calls[0]!.url).toContain(
      "select=panel_changed_at,publish_started_at",
    );
  });

  it("un negocio sin fila o con nulos da marcas vacías", async () => {
    stubFetch(200, []);
    expect(await readPublishMarks(fakeEnv, "t1")).toEqual({
      panel_changed_at: null,
      publish_started_at: null,
    });
  });

  it("falla con un código claro si la base falla", async () => {
    stubFetch(500, {});
    await expect(readPublishMarks(fakeEnv, "t1")).rejects.toThrow(
      "publish_marks_read_failed_500",
    );
  });
});

describe("listPublishMarks", () => {
  it("devuelve un mapa por negocio con una sola consulta", async () => {
    const calls = stubFetch(200, [
      { id: "t1", panel_changed_at: "a", publish_started_at: null },
      { id: "t2", panel_changed_at: null, publish_started_at: "b" },
    ]);
    const map = await listPublishMarks(fakeEnv);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain(
      "select=id,panel_changed_at,publish_started_at",
    );
    expect(map.get("t1")).toEqual({
      panel_changed_at: "a",
      publish_started_at: null,
    });
    expect(map.get("t2")?.publish_started_at).toBe("b");
  });
});

describe("claimStartedMark", () => {
  it("es true si el PATCH devolvió fila y false si no", async () => {
    stubFetch(200, [{ id: "t1" }]);
    expect(
      await claimStartedMark(
        fakeEnv,
        "t1",
        "2026-11-06T10:00:00.000Z",
        "2026-11-06T09:57:00.000Z",
      ),
    ).toBe(true);
    stubFetch(200, []);
    expect(
      await claimStartedMark(
        fakeEnv,
        "t1",
        "2026-11-06T10:00:00.000Z",
        "2026-11-06T09:57:00.000Z",
      ),
    ).toBe(false);
  });

  it("condiciona el PATCH a que la marca esté libre", async () => {
    const calls = stubFetch(200, [{ id: "t1" }]);
    await claimStartedMark(
      fakeEnv,
      "t1",
      "2026-11-06T10:00:00.000Z",
      "2026-11-06T09:57:00.000Z",
    );
    const call = calls[0]!;
    expect(call.init?.method).toBe("PATCH");
    expect(decodeURIComponent(call.url)).toContain(
      "or=(publish_started_at.is.null,publish_started_at.lt.2026-11-06T09:57:00.000Z)",
    );
    expect(JSON.parse(String(call.init?.body))).toEqual({
      publish_started_at: "2026-11-06T10:00:00.000Z",
    });
  });

  it("falla con un código claro si la base falla", async () => {
    stubFetch(500, {});
    await expect(claimStartedMark(fakeEnv, "t1", "a", "b")).rejects.toThrow(
      "publish_mark_failed_500",
    );
  });
});

describe("clearStartedMark", () => {
  it("pone la marca en null solo si sigue siendo la nuestra", async () => {
    const calls = stubFetch(200, []);
    await clearStartedMark(fakeEnv, "t1", "2026-11-06T10:00:00.000Z");
    expect(calls[0]!.init?.method).toBe("PATCH");
    expect(decodeURIComponent(calls[0]!.url)).toContain(
      "publish_started_at=eq.2026-11-06T10:00:00.000Z",
    );
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      publish_started_at: null,
    });
  });
});

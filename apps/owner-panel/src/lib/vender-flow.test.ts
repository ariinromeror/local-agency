import { describe, expect, it, vi } from "vitest";
import { createVenderFlow } from "./vender-flow";

const PAELLA = { id: "d1", name: "Paella" };
const FLAN = { id: "d2", name: "Flan" };

function setup(counts: Record<string, number> = {}) {
  let n = 0;
  const sell = vi.fn(async (_dishId: string) => ({
    saleId: `s${++n}`,
    shortage: [] as { ingredient: string; missing: number }[],
  }));
  const undo = vi.fn(async (_saleId: string) => ({ id: "x" }));
  return { sell, undo, flow: createVenderFlow({ sell, undo }, counts) };
}

describe("createVenderFlow", () => {
  it("un toque vende, sube el contador y deja deshacer", async () => {
    const { flow, sell } = setup({ d1: 2 });
    const out = await flow.tap(PAELLA);
    expect(sell).toHaveBeenCalledWith("d1");
    expect(out.toast).toBe("Vendido: Paella");
    expect(flow.counts()["d1"]).toBe(3);
    expect(flow.last()).toEqual({
      saleId: "s1",
      dishId: "d1",
      dishName: "Paella",
    });
  });

  it("deshacer borra la venta y baja el contador (toque por error)", async () => {
    const { flow, undo } = setup();
    await flow.tap(PAELLA);
    await flow.tap(PAELLA);
    expect(flow.counts()["d1"]).toBe(2);
    expect(await flow.undoLast()).toBe(true);
    expect(undo).toHaveBeenCalledWith("s2");
    expect(flow.counts()["d1"]).toBe(1);
    expect(flow.last()).toBeNull();
  });

  it("sin nada que deshacer no llama al servidor", async () => {
    const { flow, undo } = setup();
    expect(await flow.undoLast()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });

  it("si vender falla, el contador no cambia y el error sube", async () => {
    const sell = vi.fn(async () => {
      throw new Error("boom");
    });
    const flow = createVenderFlow({ sell, undo: vi.fn() }, { d1: 1 });
    await expect(flow.tap(PAELLA)).rejects.toThrow("boom");
    expect(flow.counts()["d1"]).toBe(1);
    expect(flow.last()).toBeNull();
  });

  it("si deshacer falla, la venta sigue y se puede reintentar", async () => {
    const sell = vi.fn(async () => ({ saleId: "s1", shortage: [] }));
    const undo = vi
      .fn()
      .mockRejectedValueOnce(new Error("off"))
      .mockResolvedValue({});
    const flow = createVenderFlow({ sell, undo }, {});
    await flow.tap(FLAN);
    await expect(flow.undoLast()).rejects.toThrow("off");
    expect(flow.counts()["d2"]).toBe(1);
    expect(flow.last()?.saleId).toBe("s1");
    expect(await flow.undoLast()).toBe(true);
    expect(flow.counts()["d2"]).toBe(0);
  });

  it("clearLast quita el aviso sin tocar nada", async () => {
    const { flow } = setup();
    await flow.tap(FLAN);
    flow.clearLast();
    expect(flow.last()).toBeNull();
    expect(flow.counts()["d2"]).toBe(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { attachCellSave } from "./cell-save";

type Handler = (e?: unknown) => void;
function fakeInput(value: string) {
  const handlers = new Map<string, Handler[]>();
  const attrs = new Map<string, string>();
  return {
    value,
    dataset: {} as Record<string, string | undefined>,
    parentElement: null,
    title: "",
    addEventListener(type: string, h: Handler) {
      handlers.set(type, [...(handlers.get(type) ?? []), h]);
    },
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    removeAttribute: (k: string) => void attrs.delete(k),
    attrs,
    fire(type: string, e: unknown = {}) {
      for (const h of handlers.get(type) ?? []) h(e);
    },
  };
}

describe("attachCellSave", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout"] }));
  afterEach(() => vi.useRealTimers());

  it("sin cambio no llama", async () => {
    const input = fakeInput("5");
    const save = vi.fn(async () => null);
    attachCellSave(input as never, save);
    input.fire("change");
    input.fire("blur");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).not.toHaveBeenCalled();
  });

  it("con cambio guarda una vez y marca data-saved 2 s", async () => {
    const input = fakeInput("5");
    const save = vi.fn(async () => null);
    attachCellSave(input as never, save);
    input.value = "6";
    input.fire("change");
    input.fire("blur");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith("6");
    expect(input.dataset["saved"]).toBe("true");
    await vi.advanceTimersByTimeAsync(2000);
    expect(input.dataset["saved"]).toBeUndefined();
  });

  it("si falla conserva lo escrito y muestra el error", async () => {
    const input = fakeInput("5");
    attachCellSave(input as never, async () => "No se pudo guardar.");
    input.value = "abc";
    input.fire("change");
    await vi.advanceTimersByTimeAsync(0);
    expect(input.value).toBe("abc");
    expect(input.dataset["error"]).toBe("No se pudo guardar.");
    expect(input.dataset["saved"]).toBeUndefined();
  });

  it("Escape devuelve el valor anterior sin guardar", async () => {
    const input = fakeInput("5");
    const save = vi.fn(async () => null);
    attachCellSave(input as never, save);
    input.value = "9";
    input.fire("keydown", { key: "Escape" });
    await vi.advanceTimersByTimeAsync(0);
    expect(input.value).toBe("5");
    expect(save).not.toHaveBeenCalled();
  });

  it("tras guardar bien, el nuevo valor es la referencia", async () => {
    const input = fakeInput("5");
    const save = vi.fn(async () => null);
    attachCellSave(input as never, save);
    input.value = "6";
    input.fire("change");
    await vi.advanceTimersByTimeAsync(0);
    input.fire("blur");
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

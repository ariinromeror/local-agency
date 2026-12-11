import { afterEach, describe, expect, it, vi } from "vitest";
import { generateAppointmentCode, generateOrderCode } from "./order-code.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("default random source (V-12)", () => {
  it("1000 order codes match PED-XXXXXXXX and none repeats", () => {
    const codes = Array.from({ length: 1000 }, () => generateOrderCode());
    for (const c of codes) expect(c).toMatch(/^PED-[A-Z0-9]{8}$/);
    expect(new Set(codes).size).toBe(1000);
  });

  it("1000 appointment codes match CIT-XXXXXXXX and none repeats", () => {
    const codes = Array.from({ length: 1000 }, () => generateAppointmentCode());
    for (const c of codes) expect(c).toMatch(/^CIT-[A-Z0-9]{8}$/);
    expect(new Set(codes).size).toBe(1000);
  });

  it("draws from crypto.getRandomValues and never from Math.random", () => {
    const math = vi.spyOn(Math, "random");
    const crypt = vi.spyOn(globalThis.crypto, "getRandomValues");
    generateOrderCode();
    generateAppointmentCode();
    expect(math).not.toHaveBeenCalled();
    expect(crypt).toHaveBeenCalled();
  });

  it("uses the whole alphabet over many draws (no stuck character)", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 400; i += 1) {
      for (const ch of generateOrderCode().slice(4)) seen.add(ch);
    }
    expect(seen.size).toBe(36);
  });
});

describe("injected random source (kept for tests)", () => {
  it("is deterministic with a fixed source", () => {
    expect(generateOrderCode(() => 0)).toBe("PED-AAAAAAAA");
    expect(generateAppointmentCode(() => 0)).toBe("CIT-AAAAAAAA");
    expect(generateOrderCode(() => 0.999999)).toBe("PED-99999999");
  });
});

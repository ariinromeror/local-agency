import { describe, expect, it } from "vitest";
import { isPanelChangePending } from "./publish-moment.js";

describe("isPanelChangePending", () => {
  it("sin cambio no hay nada pendiente", () => {
    expect(isPanelChangePending(null, null)).toBe(false);
    expect(isPanelChangePending(null, "2026-11-12T10:00:00.000001+00:00")).toBe(
      false,
    );
  });

  it("un cambio y nunca publicado está pendiente", () => {
    expect(isPanelChangePending("2026-11-12T10:00:00.000001+00:00", null)).toBe(
      true,
    );
  });

  it("distingue los microsegundos", () => {
    expect(
      isPanelChangePending(
        "2026-11-12T10:00:00.000002+00:00",
        "2026-11-12T10:00:00.000001+00:00",
      ),
    ).toBe(true);
    expect(
      isPanelChangePending(
        "2026-11-12T10:00:00.000001+00:00",
        "2026-11-12T10:00:00.000002+00:00",
      ),
    ).toBe(false);
    expect(
      isPanelChangePending(
        "2026-11-12T10:00:00.000001+00:00",
        "2026-11-12T10:00:00.000001+00:00",
      ),
    ).toBe(false);
  });

  it("una fecha ilegible no cuenta como cambio", () => {
    expect(isPanelChangePending("basura", null)).toBe(false);
  });
});

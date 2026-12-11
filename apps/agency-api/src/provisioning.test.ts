import { describe, expect, it } from "vitest";
import {
  createInitialProvisioning,
  parseAdvance,
  parseProvisioning,
  provisioningProgress,
  type ProvisioningState,
} from "./provisioning.js";

describe("createInitialProvisioning", () => {
  it("starts with six pending steps (none about Google Sheet) and no guessable Telegram payload", () => {
    const state = createInitialProvisioning();
    expect(state.version).toBe(1);
    expect(state.steps.map((x) => x.id)).toEqual([
      "telegram_link",
      "telegram_chat_id",
      "site_url",
      "pages_rebuild",
      "manuals_sent",
      "broadcast_ready",
    ]);
    expect(state.steps.every((s) => s.status === "pending")).toBe(true);
    expect(state).not.toHaveProperty("telegram_start_payload");
  });
});

describe("parseProvisioning", () => {
  it("accepts a version-1 state and rejects anything else", () => {
    const state = createInitialProvisioning();
    expect(parseProvisioning(state)).toEqual(state);
    expect(parseProvisioning(null)).toBeNull();
    expect(parseProvisioning("x")).toBeNull();
    expect(parseProvisioning({ version: 2, steps: [] })).toBeNull();
    expect(parseProvisioning({ version: 1 })).toBeNull();
  });
});

describe("parseProvisioning: a checklist saved before B4", () => {
  it("ignores the Sheet steps and keeps the rest, in order", () => {
    const old = {
      ...createInitialProvisioning(),
      steps: [
        { id: "sheet_clone", label: "Clonar", status: "done" },
        { id: "sheet_seed", label: "Sembrar", status: "manual" },
        { id: "telegram_link", label: "Deep link", status: "done" },
        { id: "site_url", label: "URL web Pages", status: "pending" },
      ],
    };
    const parsed = parseProvisioning(old);
    expect(parsed?.steps.map((x) => x.id)).toEqual([
      "telegram_link",
      "site_url",
    ]);
    expect(provisioningProgress(parsed!)).toMatchObject({
      done: 1,
      total: 2,
    });
  });
});

describe("provisioningProgress", () => {
  const withStatuses = (statuses: string[]): ProvisioningState => ({
    ...createInitialProvisioning(),
    steps: statuses.map((status, i) => ({
      id: "site_url" as const,
      label: `s${i}`,
      status: status as "pending",
    })),
  });

  it("counts done, skipped and manual as finished", () => {
    expect(
      provisioningProgress(
        withStatuses(["done", "skipped", "manual", "pending"]),
      ),
    ).toEqual({
      done: 3,
      total: 4,
      pending: 1,
      blocked: false,
    });
  });

  it("flags blocked when any step is in error", () => {
    expect(provisioningProgress(withStatuses(["done", "error"])).blocked).toBe(
      true,
    );
  });
});

describe("parseAdvance", () => {
  const OK = { step: "pages_rebuild", status: "done" };

  it("accepts a step and a status", () => {
    expect(parseAdvance(OK)).toEqual(OK);
  });

  it.each([
    ["a non-object body", null, "invalid_body"],
    ["an unknown step", { ...OK, step: "launch_rocket" }, "invalid_step"],
    ["a missing step", { status: "done" }, "invalid_step"],
    ["an unknown status", { ...OK, status: "finished" }, "invalid_status"],
    [
      "a non-https site_url",
      { ...OK, site_url: "http://x.pages.dev" },
      "invalid_site_url",
    ],
    [
      "a Sheet step (removed in B4)",
      { ...OK, step: "sheet_clone" },
      "invalid_step",
    ],
    ["the other Sheet step", { ...OK, step: "sheet_seed" }, "invalid_step"],
    [
      "a non-numeric Telegram chat",
      { ...OK, telegram_chat_id: "@canal" },
      "invalid_telegram_chat_id",
    ],
    [
      "a too-short Telegram chat",
      { ...OK, telegram_chat_id: "123" },
      "invalid_telegram_chat_id",
    ],
  ])("rejects %s", (_label, body, code) => {
    expect(() => parseAdvance(body)).toThrow(code);
  });

  it("saves the web as the origin a browser sends: lowercase domain, no trailing slash", () => {
    expect(
      parseAdvance({ ...OK, site_url: "https://Boutique-Aurora.pages.dev/" })
        .site_url,
    ).toBe("https://boutique-aurora.pages.dev");
  });

  it.each([
    ["a path", "https://x.pages.dev/tienda"],
    ["a query", "https://x.pages.dev/?a=1"],
    ["http", "http://x.pages.dev"],
    ["something that is not an address", "no es url"],
  ])("rejects a web with %s as invalid_site_url", (_label, site_url) => {
    expect(() => parseAdvance({ ...OK, site_url })).toThrow("invalid_site_url");
  });

  it("keeps valid identifiers, trimmed, and caps the note at 400 characters", () => {
    const out = parseAdvance({
      ...OK,
      site_url: " https://x.pages.dev ",
      telegram_chat_id: " -100123456 ",
      note: "n".repeat(500),
    });
    expect(out).toMatchObject({
      site_url: "https://x.pages.dev",
      telegram_chat_id: "-100123456",
    });
    expect(out.note).toHaveLength(400);
    expect(out).not.toHaveProperty("sheet_id");
  });
});

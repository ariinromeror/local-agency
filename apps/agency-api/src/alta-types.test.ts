import { describe, expect, it } from "vitest";
import {
  ALTA_STEPS,
  parseAltaSummary,
  type AltaIssue,
  type AltaItem,
  type AltaStatus,
  type AltaSummary,
} from "./alta-types.js";

const GOOD = {
  checked_at: "2026-11-09T10:00:00.000Z",
  missing: 0,
  warn: 1,
  first_issue: {
    step: "web",
    item: "turnstile",
    status: "warn",
    reason: "not_confirmed",
  },
};

describe("ALTA_STEPS", () => {
  it("lists the 6 lights in 4 steps, in the order of the screen", () => {
    expect(ALTA_STEPS.map((s) => [s.id, s.items])).toEqual([
      ["catalog", ["catalog_ready"]],
      ["web", ["site_saved", "turnstile"]],
      ["telegram", ["telegram"]],
      ["publish", ["billing", "site_live"]],
    ]);
  });
});

describe("parseAltaSummary", () => {
  it("tolerates a summary saved by the old Sheet semaphore (first_issue becomes null)", () => {
    const old = {
      ...GOOD,
      first_issue: {
        step: "catalog",
        item: "sheet_saved",
        status: "missing",
        reason: "no_sheet",
      },
    };
    expect(parseAltaSummary(old)).toEqual({ ...GOOD, first_issue: null });
  });

  it("returns a well-formed summary as it is", () => {
    const parsed: AltaSummary | null = parseAltaSummary(GOOD);
    expect(parsed).toEqual(GOOD);
  });

  it("keeps first_issue null and gives a null reason when it is missing", () => {
    expect(parseAltaSummary({ ...GOOD, first_issue: null })).toEqual({
      ...GOOD,
      first_issue: null,
    });
    const issue = { step: "telegram", item: "telegram", status: "missing" };
    expect(
      parseAltaSummary({ ...GOOD, first_issue: issue })?.first_issue,
    ).toEqual({ ...issue, reason: null });
  });

  it.each([
    ["null", null],
    ["a string", "x"],
    ["an unreadable date", { ...GOOD, checked_at: "ayer" }],
    ["a missing date", { ...GOOD, checked_at: undefined }],
    ["a text count", { ...GOOD, missing: "x" }],
    ["a negative count", { ...GOOD, warn: -1 }],
    ["a fractional count", { ...GOOD, missing: 1.5 }],
  ])("returns null for %s", (_label, raw) => {
    expect(parseAltaSummary(raw)).toBeNull();
  });

  it.each([
    ["an unknown item", { ...GOOD.first_issue, item: "nope" }],
    ["an unknown step", { ...GOOD.first_issue, step: "nope" }],
    ["an ok status", { ...GOOD.first_issue, status: "ok" }],
    ["a waiting status", { ...GOOD.first_issue, status: "waiting" }],
  ])("drops first_issue with %s but keeps the rest", (_label, issue) => {
    expect(parseAltaSummary({ ...GOOD, first_issue: issue })).toEqual({
      ...GOOD,
      first_issue: null,
    });
  });
});

it("AltaItem allows reason and data to be left out", () => {
  const status: AltaStatus = "ok";
  const item: AltaItem = { id: "telegram", status };
  expect(item.reason).toBeUndefined();
});

it("a parsed first_issue is an AltaIssue with a string or null reason", () => {
  const issue: AltaIssue | null = parseAltaSummary(GOOD)?.first_issue ?? null;
  expect(issue?.reason).toBe("not_confirmed");
});

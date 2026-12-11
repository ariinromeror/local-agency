import { describe, expect, it } from "vitest";
import { collectRows, summarize } from "./sql-results.mjs";

const row = (test_id, passed, detail = "") => ({ test_id, passed, detail });

describe("collectRows", () => {
  it("keeps only the rows of a result set that look like test results", () => {
    const batches = [
      { rows: [] },
      { rows: [{ other: 1 }] },
      { rows: [row("T1", true), row("T2", false, "boom")] },
      undefined,
    ];
    expect(collectRows(batches)).toEqual([
      row("T1", true),
      row("T2", false, "boom"),
    ]);
  });

  it("accepts a single result as well as an array of them", () => {
    expect(collectRows({ rows: [row("A1", true)] })).toEqual([row("A1", true)]);
  });

  it("returns nothing for a script that printed no test rows", () => {
    expect(collectRows([{ rows: [] }])).toEqual([]);
  });
});

describe("summarize", () => {
  it("is ok when every row of every file passed", () => {
    const s = summarize([
      { file: "a.sql", rows: [row("T1", true), row("T2", true)] },
      { file: "b.sql", rows: [row("B1", true)] },
    ]);
    expect(s).toMatchObject({ total: 3, failed: [], errors: [], ok: true });
  });

  it("is NOT ok when any row failed, and names the file and test", () => {
    const s = summarize([
      { file: "a.sql", rows: [row("T1", true)] },
      { file: "b.sql", rows: [row("B1", false, "se esperaba 0")] },
    ]);
    expect(s.ok).toBe(false);
    expect(s.failed).toEqual([
      { file: "b.sql", test_id: "B1", detail: "se esperaba 0" },
    ]);
  });

  it("is NOT ok when a file raised an error, even if other rows passed", () => {
    const s = summarize([
      { file: "a.sql", rows: [row("T1", true)] },
      { file: "b.sql", rows: [], error: "relation x does not exist" },
    ]);
    expect(s.ok).toBe(false);
    expect(s.errors).toEqual([
      { file: "b.sql", error: "relation x does not exist" },
    ]);
  });

  it("is NOT ok when a file produced no test rows (it did not really run anything)", () => {
    const s = summarize([
      { file: "a.sql", rows: [row("T1", true)] },
      { file: "empty.sql", rows: [] },
    ]);
    expect(s.ok).toBe(false);
    expect(s.errors).toEqual([
      { file: "empty.sql", error: "no test rows returned" },
    ]);
  });

  it("is NOT ok when there are no files at all", () => {
    expect(summarize([]).ok).toBe(false);
  });

  it("treats only a strict true as a pass (a null or truthy-looking value is a failure)", () => {
    const s = summarize([
      {
        file: "a.sql",
        rows: [row("T1", null), row("T2", "t"), row("T3", true)],
      },
    ]);
    expect(s.failed.map((f) => f.test_id)).toEqual(["T1", "T2"]);
    expect(s.ok).toBe(false);
  });
});

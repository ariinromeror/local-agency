import { describe, expect, it } from "vitest";
import { collectForbiddenChanges, parseNameStatus } from "./migrations.mjs";

const fakeGit = (result) => () => result;

describe("parseNameStatus", () => {
  it("parses a rename as an R change with both paths", () => {
    expect(parseNameStatus("R100\ta.sql\tb.sql")).toEqual({
      status: "R",
      path: "a.sql -> b.sql",
    });
  });

  it("parses modified, added and deleted files", () => {
    expect(parseNameStatus("M\tsupabase/migrations/x.sql")).toEqual({
      status: "M",
      path: "supabase/migrations/x.sql",
    });
    expect(parseNameStatus("A\ty.sql")).toEqual({ status: "A", path: "y.sql" });
    expect(parseNameStatus("D\tz.sql")).toEqual({ status: "D", path: "z.sql" });
  });

  it("ignores blank or malformed lines", () => {
    expect(parseNameStatus("")).toBeNull();
    expect(parseNameStatus("   ")).toBeNull();
    expect(parseNameStatus("M")).toBeNull();
  });
});

describe("collectForbiddenChanges", () => {
  it("returns nothing for an empty diff", () => {
    const git = fakeGit({ status: 0, stdout: "", stderr: "" });
    expect(collectForbiddenChanges("x", ["diff"], git)).toEqual([]);
  });

  it("allows added files and reports modified, deleted and renamed ones", () => {
    const git = fakeGit({
      status: 0,
      stderr: "",
      stdout: [
        "A\tsupabase/migrations/new.sql",
        "M\tsupabase/migrations/old.sql",
        "D\tsupabase/migrations/gone.sql",
        "R100\tsupabase/migrations/a.sql\tsupabase/migrations/b.sql",
        "M\tsupabase/migrations/README.md",
      ].join("\n"),
    });
    expect(collectForbiddenChanges("tree", ["diff"], git)).toEqual([
      "tree: M supabase/migrations/old.sql",
      "tree: D supabase/migrations/gone.sql",
      "tree: R supabase/migrations/a.sql -> supabase/migrations/b.sql",
    ]);
  });

  it("throws when git could not run (status null, empty stderr)", () => {
    const git = fakeGit({ status: null, stdout: "", stderr: "" });
    expect(() => collectForbiddenChanges("tree", ["diff"], git)).toThrow(
      /git failed \(tree\)/,
    );
  });

  it("throws when git exits non-zero with no stderr", () => {
    const git = fakeGit({ status: 128, stdout: "", stderr: "" });
    expect(() => collectForbiddenChanges("tree", ["diff"], git)).toThrow(
      /git failed \(tree\)/,
    );
  });

  it("throws and includes stderr when git reports an error", () => {
    const git = fakeGit({
      status: 128,
      stdout: "",
      stderr: "fatal: bad revision",
    });
    expect(() => collectForbiddenChanges("tree", ["diff"], git)).toThrow(
      /fatal: bad revision/,
    );
  });

  it("throws when spawning git itself failed", () => {
    const git = fakeGit({
      status: null,
      stdout: "",
      stderr: "",
      error: new Error("spawn git ENOENT"),
    });
    expect(() => collectForbiddenChanges("tree", ["diff"], git)).toThrow(
      /spawn git ENOENT/,
    );
  });

  it("does not trust stdout from a failed git", () => {
    const git = fakeGit({ status: 1, stdout: "A\tx.sql", stderr: "" });
    expect(() => collectForbiddenChanges("tree", ["diff"], git)).toThrow();
  });
});

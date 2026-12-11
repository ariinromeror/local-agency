import { describe, expect, it } from "vitest";
import { parseGroqIntentOutput } from "./groq-intent.js";

describe("parseGroqIntentOutput", () => {
  it("parses valid intent JSON", () => {
    expect(
      parseGroqIntentOutput('{"intent":"hours","confidence":0.9}'),
    ).toEqual({
      intent: "hours",
      confidence: 0.9,
    });
  });

  it("falls back to unknown on garbage", () => {
    expect(parseGroqIntentOutput("not-json")).toEqual({ intent: "unknown" });
  });
});

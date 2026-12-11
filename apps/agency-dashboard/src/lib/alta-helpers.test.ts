import { describe, expect, it } from "vitest";
import { proposedSiteUrl, siteHost } from "./alta-helpers";

describe("proposedSiteUrl", () => {
  it("proposes https://<code>.mimbri.com for a code Cloudflare accepts as a project name", () => {
    expect(proposedSiteUrl("boutique-aurora")).toBe(
      "https://boutique-aurora.mimbri.com",
    );
    expect(proposedSiteUrl("ab")).toBe("https://ab.mimbri.com");
    expect(proposedSiteUrl("a".repeat(58))).toBe(
      `https://${"a".repeat(58)}.mimbri.com`,
    );
  });

  it.each([
    ["a single letter", "a"],
    ["59 characters", "x".repeat(59)],
    ["a leading dash", "-abc"],
    ["a trailing dash", "abc-"],
    ["capitals", "Boutique"],
    ["a space", "bou tique"],
    ["nothing", ""],
  ])("proposes nothing for %s", (_label, slug) => {
    expect(proposedSiteUrl(slug)).toBeNull();
  });
});

describe("siteHost", () => {
  it("gives the host of an address", () => {
    expect(siteHost("https://boutique-aurora.pages.dev")).toBe(
      "boutique-aurora.pages.dev",
    );
  });

  it("gives the text as it came when it is not an address", () => {
    expect(siteHost("no es url")).toBe("no es url");
  });
});

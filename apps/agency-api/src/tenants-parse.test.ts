import { describe, expect, it } from "vitest";
import { siteOriginFromInput } from "./integrations.js";
import { parseCreateTenant, parsePatchTenant } from "./tenants.js";

const VALID = {
  slug: "horno-del-barrio",
  name: "Horno del Barrio",
  country_code: "EC",
};

describe("parseCreateTenant", () => {
  it("accepts a minimal body and applies the defaults", () => {
    expect(parseCreateTenant(VALID)).toEqual({
      slug: "horno-del-barrio",
      name: "Horno del Barrio",
      country_code: "EC",
      order_channel: "telegram_ops",
      fulfillment_methods: "both",
      trial_days: 14,
    });
  });

  it("normalises the slug and the country code to the canonical case", () => {
    const out = parseCreateTenant({
      ...VALID,
      slug: "  Horno-Del-Barrio ",
      country_code: "ec",
    });
    expect(out.slug).toBe("horno-del-barrio");
    expect(out.country_code).toBe("EC");
  });

  it.each([
    ["not an object", null, "invalid_body"],
    ["a string", "x", "invalid_body"],
    ["slug with spaces", { ...VALID, slug: "horno barrio" }, "invalid_slug"],
    ["slug with accents", { ...VALID, slug: "panadería" }, "invalid_slug"],
    ["slug with a double dash", { ...VALID, slug: "a--b" }, "invalid_slug"],
    ["slug starting with a dash", { ...VALID, slug: "-abc" }, "invalid_slug"],
    ["empty slug", { ...VALID, slug: "" }, "invalid_slug"],
    ["slug over 64 chars", { ...VALID, slug: "a".repeat(65) }, "invalid_slug"],
    ["name of 1 char", { ...VALID, name: "A" }, "invalid_name"],
    [
      "name over 120 chars",
      { ...VALID, name: "a".repeat(121) },
      "invalid_name",
    ],
    ["missing name", { slug: "ok", country_code: "EC" }, "invalid_name"],
    [
      "country code of 3 letters",
      { ...VALID, country_code: "ECU" },
      "invalid_country_code",
    ],
    [
      "country code with a digit",
      { ...VALID, country_code: "E1" },
      "invalid_country_code",
    ],
    [
      "missing country code",
      { slug: "ok", name: "Ok" },
      "invalid_country_code",
    ],
    [
      "unknown template",
      { ...VALID, template_id: "no_existe" },
      "invalid_template_id",
    ],
  ])("rejects %s", (_label, body, code) => {
    expect(() => parseCreateTenant(body)).toThrow(code);
  });

  it("the slug rejection is a 400 ApiError", () => {
    try {
      parseCreateTenant({ ...VALID, slug: "BAD SLUG" });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toMatchObject({ code: "invalid_slug", status: 400 });
    }
  });

  it("falls back to defaults for unknown channel, methods and bad trial days", () => {
    const out = parseCreateTenant({
      ...VALID,
      order_channel: "carrier_pigeon",
      fulfillment_methods: "teleport",
      trial_days: -3,
    });
    expect(out).toMatchObject({
      order_channel: "telegram_ops",
      fulfillment_methods: "both",
      trial_days: 14,
    });
    expect(parseCreateTenant({ ...VALID, trial_days: 7.5 }).trial_days).toBe(
      14,
    );
    expect(parseCreateTenant({ ...VALID, trial_days: 30 }).trial_days).toBe(30);
  });

  it("keeps a theme that exists and rejects one that does not", () => {
    expect(
      parseCreateTenant({ ...VALID, theme_id: "warm-bakery" }).theme_id,
    ).toBe("warm-bakery");
    expect(() =>
      parseCreateTenant({ ...VALID, theme_id: "no-existe" }),
    ).toThrow("invalid_theme_id");
    expect(() =>
      parseCreateTenant({ ...VALID, theme_id: "Soft Beauty" }),
    ).toThrow("invalid_theme_id");
  });

  it("create accepts known look ids, rejects unknown, and blank means not set", () => {
    const ok = parseCreateTenant({
      ...VALID,
      palette_id: "marfil-cafe",
      font_pair_id: "clasica",
      accent_override: "salvia",
    });
    expect(ok.palette_id).toBe("marfil-cafe");
    expect(ok.font_pair_id).toBe("clasica");
    expect(ok.accent_override).toBe("salvia");
    const blank = parseCreateTenant({
      ...VALID,
      palette_id: "",
      font_pair_id: " ",
      accent_override: "",
    });
    expect(blank).not.toHaveProperty("palette_id");
    expect(blank).not.toHaveProperty("font_pair_id");
    expect(blank).not.toHaveProperty("accent_override");
    expect(() => parseCreateTenant({ ...VALID, palette_id: "x-y" })).toThrow(
      "invalid_palette_id",
    );
    expect(() => parseCreateTenant({ ...VALID, font_pair_id: "x-y" })).toThrow(
      "invalid_font_pair_id",
    );
    expect(() =>
      parseCreateTenant({ ...VALID, accent_override: "x-y" }),
    ).toThrow("invalid_accent_id");
  });

  it("a blank theme_id means no theme chosen, not an error", () => {
    expect(parseCreateTenant({ ...VALID, theme_id: "  " })).not.toHaveProperty(
      "theme_id",
    );
  });

  it("keeps a valid channel, methods and booking mode", () => {
    const out = parseCreateTenant({
      ...VALID,
      order_channel: "whatsapp_cloud",
      fulfillment_methods: "delivery",
      booking_mode: "hybrid",
    });
    expect(out).toMatchObject({
      order_channel: "whatsapp_cloud",
      fulfillment_methods: "delivery",
      booking_mode: "hybrid",
    });
  });
});

describe("parsePatchTenant", () => {
  it.each([
    ["an empty patch", {}, "empty_patch"],
    ["only unknown keys", { foo: 1 }, "empty_patch"],
    ["not an object", null, "invalid_body"],
    ["a name of 1 char", { name: "A" }, "invalid_name"],
    ["a name over 120 chars", { name: "a".repeat(121) }, "invalid_name"],
    [
      "a non-https site",
      { site_url: "http://x.pages.dev" },
      "invalid_site_url",
    ],
    [
      "a site without a scheme",
      { site_url: "x.pages.dev" },
      "invalid_site_url",
    ],
    [
      "a theme that does not exist",
      { theme_id: "no-existe" },
      "invalid_theme_id",
    ],
    [
      "a theme written with capitals",
      { theme_id: "Soft Beauty" },
      "invalid_theme_id",
    ],
    ["a blank theme", { theme_id: "  " }, "invalid_theme_id"],
  ])("rejects %s", (_label, body, code) => {
    expect(() => parsePatchTenant(body)).toThrow(code);
  });

  it("accepts a theme that exists, and a bad theme is a 400 ApiError", () => {
    expect(parsePatchTenant({ theme_id: "soft-beauty" })).toEqual({
      theme_id: "soft-beauty",
    });
    try {
      parsePatchTenant({ theme_id: "no-existe" });
      throw new Error("should have thrown");
    } catch (err) {
      expect(err).toMatchObject({ code: "invalid_theme_id", status: 400 });
    }
  });

  it("accepts known palette, font pair and accent; blank or null become null (remove)", () => {
    expect(
      parsePatchTenant({
        palette_id: "marfil-cafe",
        font_pair_id: "clasica",
        accent_override: "salvia",
      }),
    ).toEqual({
      palette_id: "marfil-cafe",
      font_pair_id: "clasica",
      accent_override: "salvia",
    });
    expect(
      parsePatchTenant({
        palette_id: "",
        font_pair_id: null,
        accent_override: "  ",
      }),
    ).toEqual({ palette_id: null, font_pair_id: null, accent_override: null });
  });

  it.each([
    [{ palette_id: "no-existe" }, "invalid_palette_id"],
    [{ font_pair_id: "no-existe" }, "invalid_font_pair_id"],
    [{ accent_override: "no-existe" }, "invalid_accent_id"],
    [{ palette_id: 5 }, "invalid_palette_id"],
  ])("rejects look %j with %s", (body, code) => {
    expect(() => parsePatchTenant(body)).toThrow(code);
  });

  it("trims owner_name and turns blank or null into null", () => {
    expect(parsePatchTenant({ owner_name: "  Ana  " })).toEqual({
      owner_name: "Ana",
    });
    for (const blank of ["", "   ", null]) {
      expect(parsePatchTenant({ owner_name: blank })).toEqual({
        owner_name: null,
      });
    }
  });

  it("accepts an owner_name of 80 characters and rejects 81 or markup", () => {
    expect(parsePatchTenant({ owner_name: "a".repeat(80) })).toEqual({
      owner_name: "a".repeat(80),
    });
    for (const bad of ["a".repeat(81), "Ana <b>", "Ana>"]) {
      try {
        parsePatchTenant({ owner_name: bad });
        throw new Error("should have thrown");
      } catch (err) {
        expect(err).toMatchObject({ code: "invalid_owner_name", status: 400 });
      }
    }
  });

  it("ignores an owner_name that is not text", () => {
    expect(() => parsePatchTenant({ owner_name: 5 })).toThrow("empty_patch");
  });

  it("ignores an unknown status or channel instead of storing it", () => {
    expect(() => parsePatchTenant({ status: "banned" })).toThrow("empty_patch");
    expect(() => parsePatchTenant({ order_channel: "sms" })).toThrow(
      "empty_patch",
    );
  });

  it("accepts each valid column", () => {
    expect(
      parsePatchTenant({
        name: "  Nuevo nombre ",
        status: "paused",
        order_channel: "whatsapp_cloud",
        fulfillment_methods: "pickup",
      }),
    ).toEqual({
      name: "Nuevo nombre",
      status: "paused",
      order_channel: "whatsapp_cloud",
      fulfillment_methods: "pickup",
    });
  });

  it("saves the web as the origin a browser sends: lowercase domain, no trailing slash", () => {
    expect(
      parsePatchTenant({ site_url: "https://Boutique-Aurora.pages.dev/" })
        .site_url,
    ).toBe("https://boutique-aurora.pages.dev");
  });

  it.each([
    ["a path", "https://x.pages.dev/tienda"],
    ["a query", "https://x.pages.dev/?a=1"],
    ["a fragment", "https://x.pages.dev/#arriba"],
    ["http", "http://x.pages.dev"],
    ["something that is not an address", "no es url"],
  ])("rejects a web with %s as invalid_site_url", (_label, site_url) => {
    expect(() => parsePatchTenant({ site_url })).toThrow("invalid_site_url");
  });

  it("an empty or null site_url clears it", () => {
    expect(parsePatchTenant({ site_url: "" }).site_url).toBeNull();
    expect(parsePatchTenant({ site_url: null }).site_url).toBeNull();
    expect(
      parsePatchTenant({ site_url: " https://x.pages.dev " }).site_url,
    ).toBe("https://x.pages.dev");
  });
});

describe("siteOriginFromInput", () => {
  it.each([
    ["https://x.pages.dev", "https://x.pages.dev"],
    ["https://x.pages.dev/", "https://x.pages.dev"],
    ["  https://X.Pages.Dev/  ", "https://x.pages.dev"],
    ["https://x.pages.dev:443", "https://x.pages.dev"],
    ["https://x.pages.dev:8443", "https://x.pages.dev:8443"],
  ])("turns %j into the origin %j", (raw, origin) => {
    expect(siteOriginFromInput(raw)).toBe(origin);
  });

  it.each([
    "http://x.pages.dev",
    "x.pages.dev",
    "no es url",
    "",
    "https://x.pages.dev/tienda",
    "https://x.pages.dev//",
    "https://x.pages.dev?a=1",
    "https://x.pages.dev/?a=1",
    "https://x.pages.dev#arriba",
    "https://usuario:clave@x.pages.dev",
  ])("rejects %j", (raw) => {
    expect(siteOriginFromInput(raw)).toBeNull();
  });
});

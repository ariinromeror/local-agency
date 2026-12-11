import { describe, expect, it } from "vitest";
import { errorAmigable, nameSavedText } from "./ui";

describe("errorAmigable: payment errors (V-06)", () => {
  it("explains a paid_at too far in the future", () => {
    expect(errorAmigable(new Error("invalid_paid_at"))).toMatch(/fecha/i);
    expect(
      errorAmigable(
        new Error("register_tenant_payment: paid_at in the future"),
      ),
    ).toMatch(/fecha/i);
  });

  it("explains an invalid idempotency key", () => {
    expect(errorAmigable(new Error("invalid_idempotency_key"))).toMatch(
      /recarga|vuelve/i,
    );
  });

  it("keeps the existing mappings", () => {
    expect(errorAmigable(new Error("origin_not_allowed"))).toMatch(/Origen/);
  });
});

describe("errorAmigable: web and theme errors of the alta", () => {
  it.each([
    [
      "invalid_site_url",
      "La web debe empezar por https y no llevar nada después del dominio, por ejemplo https://mi-tienda.mimbri.com.",
    ],
    [
      "invalid_site_url_in_use",
      "Esa web ya es de otro negocio. Elige otro nombre.",
    ],
    ["invalid_theme_id", "Ese tema no existe. Elige uno de la lista."],
  ])(
    "%s gets its own text (the _in_use ones are not swallowed by the plain code)",
    (code, text) => {
      expect(errorAmigable(new Error(code))).toBe(text);
    },
  );
});

describe("errorAmigable: server errors now arrive as codes (S-08)", () => {
  it("a generic server failure gets a calm, actionable message", () => {
    expect(errorAmigable(new Error("request_failed"))).toMatch(/inesperado/i);
  });

  it.each(["config_supabase_url", "config_service_role_key"])(
    "%s explains the missing Supabase configuration in Spanish",
    (code) => {
      expect(errorAmigable(new Error(code))).toMatch(
        /^Falta la clave secreta de Supabase/,
      );
    },
  );

  it("config_telegram_bot_username says the bot name is missing on the server", () => {
    expect(errorAmigable(new Error("config_telegram_bot_username"))).toBe(
      "Falta el nombre del bot de Telegram en la configuración del servidor (TELEGRAM_BOT_USERNAME).",
    );
  });

  it("config_operator_user_id explains the missing operator user", () => {
    expect(errorAmigable(new Error("config_operator_user_id"))).toMatch(
      /usuario operador/i,
    );
  });
});

describe("errorAmigable: the Sheet codes are gone (B4)", () => {
  it("a leftover Sheet code falls into the generic text, not a Sheet instruction", () => {
    expect(errorAmigable(new Error("invalid_sheet_id"))).not.toMatch(/Sheet/);
    expect(errorAmigable(new Error("alta_confirm_needs_sheet"))).not.toMatch(
      /Sheet/,
    );
  });
});

describe("errorAmigable: client name and alta confirmations", () => {
  it.each([
    [
      "invalid_owner_name",
      "El nombre del cliente admite hasta 80 letras, sin < ni >.",
    ],
    ["alta_confirm_needs_site", "Primero guarda la dirección web."],
  ])("%s has its own text", (code, text) => {
    expect(errorAmigable(new Error(code))).toBe(text);
  });
});

describe("nameSavedText", () => {
  it("avisa dónde se ve el nombre nuevo", () => {
    expect(nameSavedText(true)).toBe(
      "Cambios guardados. El nombre nuevo ya sale en el panel y en los avisos; en la tienda, al pulsar «Publicar tienda».",
    );
  });
  it("sin cambio de nombre, el aviso corto", () => {
    expect(nameSavedText(false)).toBe("Cambios guardados");
  });
});

describe("errorAmigable: look errors", () => {
  it("translates the three look codes", () => {
    for (const c of [
      "invalid_palette_id",
      "invalid_font_pair_id",
      "invalid_accent_id",
    ]) {
      const t = errorAmigable(new Error(c));
      expect(t).not.toContain("invalid_");
    }
  });
});

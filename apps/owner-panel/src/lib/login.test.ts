import { describe, expect, it } from "vitest";
import { cleanOtp, isEmail, loginErrorText, normalizeEmail } from "./login";

describe("normalizeEmail", () => {
  it("recorta y pasa a minúsculas", () => {
    expect(normalizeEmail("  Ana@Gmail.COM ")).toBe("ana@gmail.com");
  });
});

describe("isEmail", () => {
  it("acepta un correo normal", () => {
    expect(isEmail("ana@gmail.com")).toBe(true);
  });
  it("rechaza un correo sin punto en el dominio", () => {
    expect(isEmail("ana@gmail")).toBe(false);
  });
  it("acepta 254 caracteres y rechaza 255", () => {
    const domain = "@gmail.com";
    const ok = "a".repeat(254 - domain.length) + domain;
    expect(ok).toHaveLength(254);
    expect(isEmail(ok)).toBe(true);
    expect(isEmail("a" + ok)).toBe(false);
  });
  it("rechaza vacío, espacios y varios @", () => {
    expect(isEmail("")).toBe(false);
    expect(isEmail("ana @gmail.com")).toBe(false);
    expect(isEmail("a@b@gmail.com")).toBe(false);
  });
});

describe("cleanOtp", () => {
  it("deja solo dígitos", () => {
    expect(cleanOtp("12 34-56 7")).toBe("123456");
  });
  it("corta a 6 dígitos", () => {
    expect(cleanOtp("1234567890")).toBe("123456");
  });
  it("vacío si no hay dígitos", () => {
    expect(cleanOtp("abc")).toBe("");
  });
});

describe("loginErrorText", () => {
  it("correo sin cuenta", () => {
    expect(loginErrorText({ code: "otp_disabled", status: 422 })).toBe(
      "Ese correo no tiene acceso. Revisa que esté bien escrito o pídele acceso a la agencia.",
    );
  });
  it("código malo o caducado", () => {
    expect(loginErrorText({ code: "otp_expired", status: 403 })).toBe(
      "El código no es correcto o ya caducó. Pide uno nuevo.",
    );
  });
  it("demasiados envíos", () => {
    expect(
      loginErrorText({ code: "over_email_send_rate_limit", status: 429 }),
    ).toBe(
      "Pediste muchos códigos seguidos. Espera unos minutos y vuelve a intentarlo.",
    );
  });
  it("correo fuera del equipo del proyecto (correo integrado)", () => {
    expect(loginErrorText({ code: "email_address_not_authorized" })).toBe(
      "Todavía no podemos enviar códigos a ese correo. Escribe a la agencia.",
    );
  });
  it("null u otro código: no pudimos conectar", () => {
    const text =
      "No pudimos conectar. Revisa tu internet y vuelve a intentarlo.";
    expect(loginErrorText(null)).toBe(text);
    expect(loginErrorText({ code: "algo_raro", status: 500 })).toBe(text);
    expect(loginErrorText({})).toBe(text);
  });
});

import { describe, expect, it } from "vitest";
import {
  coverSavedText,
  nameLockedText,
  settingsErrorText,
  validateSettings,
  type SettingsValues,
} from "./settings-view";

const ok: SettingsValues = {
  nombre_negocio: "Aurora",
  mensaje_bienvenida: "Moda con calma",
  horarios: "Lunes a viernes: 9:00 – 18:00",
  direccion: "Calle 1",
  whatsapp: "+593 99 123 4567",
  texto_pago: "Efectivo o transferencia",
  portada_url: "",
};

describe("validateSettings", () => {
  it("acepta datos completos y también campos opcionales vacíos", () => {
    expect(validateSettings(ok)).toBeNull();
    expect(
      validateSettings({
        ...ok,
        mensaje_bienvenida: "",
        horarios: "",
        direccion: "",
        whatsapp: "",
        texto_pago: "",
        portada_url: "",
      }),
    ).toBeNull();
  });

  it("ya no valida el nombre (lo cambia la agencia)", () => {
    expect(validateSettings({ ...ok, nombre_negocio: "" })).toBeNull();
    expect(
      validateSettings({ ...ok, nombre_negocio: "x".repeat(200) }),
    ).toBeNull();
  });

  it("explica que el nombre lo cambia la agencia", () => {
    expect(nameLockedText()).toBe(
      "El nombre lo cambia tu agencia. Escríbenos si quieres otro.",
    );
  });

  it("rechaza un WhatsApp que no tiene entre 8 y 15 dígitos", () => {
    expect(validateSettings({ ...ok, whatsapp: "123" })).toBe("whatsapp");
    expect(validateSettings({ ...ok, whatsapp: "hola" })).toBe("whatsapp");
  });

  it("rechaza textos demasiado largos", () => {
    expect(
      validateSettings({ ...ok, mensaje_bienvenida: "x".repeat(201) }),
    ).toBe("tagline");
    expect(validateSettings({ ...ok, horarios: "x".repeat(501) })).toBe(
      "hours",
    );
    expect(validateSettings({ ...ok, direccion: "x".repeat(201) })).toBe(
      "address",
    );
    expect(validateSettings({ ...ok, texto_pago: "x".repeat(201) })).toBe(
      "payment",
    );
    expect(validateSettings({ ...ok, texto_pago: "x".repeat(200) })).toBeNull();
  });
});

describe("settingsErrorText", () => {
  it("explica cómo pagar", () => {
    expect(settingsErrorText("payment")).toBe(
      "«Cómo pagar» es muy largo (máximo 200 letras).",
    );
  });

  it("explica cada campo", () => {
    expect(settingsErrorText("whatsapp")).toBe(
      "El WhatsApp debe tener solo números, con código de país (por ejemplo 593991234567).",
    );
    expect(settingsErrorText("tagline")).toBe(
      "El lema es muy largo (máximo 200 letras).",
    );
    expect(settingsErrorText("hours")).toBe(
      "El horario es muy largo (máximo 500 letras).",
    );
    expect(settingsErrorText("address")).toBe(
      "La dirección es muy larga (máximo 200 letras).",
    );
  });
});

describe("coverSavedText", () => {
  it("avisa que se verá al publicar", () => {
    expect(coverSavedText()).toBe(
      "Listo. Se verá en tu tienda cuando pulses Publicar.",
    );
  });
});

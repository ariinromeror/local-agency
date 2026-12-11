import { describe, expect, it } from "vitest";
import {
  isSameEmail,
  ownerAccessSentence,
  ownerChangeConfirmText,
  ownerErrorText,
} from "./owner-access-panel";

describe("ownerErrorText", () => {
  it("explains an email that does not look valid", () => {
    expect(ownerErrorText(new Error("invalid_owner_email"))).toBe(
      "Ese correo no parece válido. Revísalo.",
    );
  });

  it("explains an email that already belongs to another business", () => {
    expect(ownerErrorText(new Error("owner_email_in_use"))).toBe(
      "Ese correo ya tiene acceso a otro negocio. Usa otro correo.",
    );
  });

  it("uses the general text of the page for anything else", () => {
    expect(ownerErrorText(new Error("request_failed"))).toBe(
      "Ocurrió un error inesperado en el servidor. Inténtalo de nuevo en un momento.",
    );
    expect(ownerErrorText(new Error("origin_not_allowed"))).toMatch(/Origen/);
  });
});

describe("ownerAccessSentence", () => {
  it("says where the owner enters and with which email", () => {
    expect(
      ownerAccessSentence("https://panel-negocios.pages.dev", "ana@gmail.com"),
    ).toBe(
      "El dueño entra en https://panel-negocios.pages.dev con su correo: ana@gmail.com.",
    );
  });
});

describe("isSameEmail", () => {
  it("ignores spaces and capitals", () => {
    expect(isSameEmail("ana@gmail.com", "  Ana@Gmail.com ")).toBe(true);
  });

  it("tells two different emails apart", () => {
    expect(isSameEmail("ana@gmail.com", "beto@gmail.com")).toBe(false);
  });
});

describe("ownerChangeConfirmText", () => {
  it("names the new owner and says the old one loses access", () => {
    expect(ownerChangeConfirmText("ana@gmail.com", "  Beto@Gmail.com ")).toBe(
      "¿Cambiar el correo del dueño a beto@gmail.com? ana@gmail.com dejará de entrar al panel en menos de un minuto.",
    );
  });
});

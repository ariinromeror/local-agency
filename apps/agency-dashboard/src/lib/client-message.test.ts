import { describe, expect, it } from "vitest";
import { clientTelegramMessage, type TelegramTarget } from "./client-message";

const L = "https://t.me/mi_bot_de_avisos?startgroup=" + "c".repeat(24);
// Midday UTC: gives "16 nov" in any time zone between -11 and +11.
const expiresAt = "2026-11-16T12:00:00.000Z";

describe("clientTelegramMessage", () => {
  it("builds the group message with the steps to create the group", () => {
    expect(
      clientTelegramMessage({
        kind: "group",
        ownerName: "Ana",
        storeName: "Boutique Aurora",
        link: L,
        expiresAt,
      }),
    ).toBe(
      "Hola Ana: para recibir los pedidos de Boutique Aurora en Telegram:\n\n" +
        "1. Crea un grupo en Telegram (por ejemplo «Pedidos Boutique Aurora»).\n" +
        `2. Abre este enlace: ${L}\n` +
        "3. Elige tu grupo y pulsa Añadir.\n" +
        "4. Verás: «Listo. Aquí te llegarán los pedidos de Boutique Aurora».\n\n" +
        "No cambies el tipo de grupo ni actives «Temas», y no saques al bot, o dejarán de llegar los pedidos. El enlace sirve una sola vez, hasta el 16 nov.",
    );
  });

  it("builds the personal message for the owner alone", () => {
    expect(
      clientTelegramMessage({
        kind: "personal",
        ownerName: "Ana",
        storeName: "Boutique Aurora",
        link: L,
        expiresAt,
      }),
    ).toBe(
      "Hola Ana: para recibir los pedidos de Boutique Aurora en Telegram:\n\n" +
        `1. Abre este enlace: ${L}\n` +
        "2. Pulsa «Iniciar».\n" +
        "3. Verás: «Listo. Aquí te llegarán los pedidos de Boutique Aurora».\n\n" +
        "No bloquees al bot, o dejarán de llegar los pedidos. El enlace sirve una sola vez, hasta el 16 nov.",
    );
  });

  it.each([null, "   ", ""])(
    "greets with just «Hola:» when the client's name is %j",
    (ownerName) => {
      const kinds: TelegramTarget[] = ["group", "personal"];
      for (const kind of kinds) {
        expect(
          clientTelegramMessage({
            kind,
            ownerName,
            storeName: "Boutique Aurora",
            link: L,
            expiresAt,
          }).startsWith("Hola: para recibir"),
        ).toBe(true);
      }
    },
  );

  it("trims the client's name", () => {
    expect(
      clientTelegramMessage({
        kind: "personal",
        ownerName: "  Ana  ",
        storeName: "X",
        link: L,
        expiresAt,
      }).startsWith("Hola Ana: para recibir"),
    ).toBe(true);
  });

  it("writes the expiry date in the given time zone", () => {
    const late = "2026-11-16T23:30:00.000Z";
    const input = {
      kind: "personal",
      ownerName: "Ana",
      storeName: "X",
      link: L,
      expiresAt: late,
    } as const;
    expect(clientTelegramMessage({ ...input, timeZone: "UTC" })).toMatch(
      /hasta el 16 nov\.$/,
    );
    expect(
      clientTelegramMessage({ ...input, timeZone: "Pacific/Auckland" }),
    ).toMatch(/hasta el 17 nov\.$/);
  });
});

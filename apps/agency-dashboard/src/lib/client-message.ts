export type TelegramTarget = "group" | "personal";

/**
 * The message the agency copies and sends to the client so they connect their own Telegram.
 * Pure: the link and its expiry come from the API, the names from the business.
 */
export function clientTelegramMessage(input: {
  kind: TelegramTarget;
  ownerName: string | null;
  storeName: string;
  link: string;
  expiresAt: string;
  timeZone?: string;
}): string {
  const name = input.ownerName?.trim() ?? "";
  const greeting = name === "" ? "Hola" : `Hola ${name}`;
  const until = new Date(input.expiresAt).toLocaleDateString("es", {
    day: "numeric",
    month: "short",
    ...(input.timeZone === undefined ? {} : { timeZone: input.timeZone }),
  });
  const done = `Verás: «Listo. Aquí te llegarán los pedidos de ${input.storeName}».`;
  const expiry = `El enlace sirve una sola vez, hasta el ${until}.`;
  const head = `${greeting}: para recibir los pedidos de ${input.storeName} en Telegram:`;

  if (input.kind === "group") {
    return [
      head,
      [
        `1. Crea un grupo en Telegram (por ejemplo «Pedidos ${input.storeName}»).`,
        `2. Abre este enlace: ${input.link}`,
        "3. Elige tu grupo y pulsa Añadir.",
        `4. ${done}`,
      ].join("\n"),
      `No cambies el tipo de grupo ni actives «Temas», y no saques al bot, o dejarán de llegar los pedidos. ${expiry}`,
    ].join("\n\n");
  }
  return [
    head,
    [
      `1. Abre este enlace: ${input.link}`,
      "2. Pulsa «Iniciar».",
      `3. ${done}`,
    ].join("\n"),
    `No bloquees al bot, o dejarán de llegar los pedidos. ${expiry}`,
  ].join("\n\n");
}

import { agoText } from "./orders-view";

type PublishState = "pending" | "publishing" | "published" | "unknown";
export type PublishStatus = {
  state: PublishState;
  lastPublishedAt: string | null;
};

/**
 * Texto del aviso de publicación (respuesta de `GET /publish/status`); null = no mostrar nada.
 * La hora de «Publicado el …» sale en la zona del negocio, igual que los pedidos.
 */
export function publishStateText(
  s: PublishStatus,
  nowMs: number,
  timeZone: string,
): string | null {
  switch (s.state) {
    case "pending":
      return "Tienes cambios sin publicar";
    case "publishing":
      return "Publicando… la tienda se actualiza en 2 o 3 minutos";
    case "published": {
      if (s.lastPublishedAt === null) return null;
      const ago = agoText(s.lastPublishedAt, nowMs, timeZone);
      if (ago === "") return null;
      return ago.startsWith("hace")
        ? `Publicado ${ago}`
        : `Publicado el ${ago}`;
    }
    default:
      return null;
  }
}

import { timeInZone } from "@local-saas-engine/core/local-day";
import { apiErrorText } from "./api";
import { agoText } from "./orders-view";
import type { PublishStatus } from "./publish-state";

/**
 * Textos de la pantalla «Publicar». El sistema solo sabe tres cosas: que hay cambios sin publicar,
 * que se pidió publicar hace poco (ventana fija de 3 minutos) o que no hay cambios desde la última
 * solicitud. NO sabe si la publicación terminó bien, y estos textos nunca lo dan por hecho.
 */

type PublishKind =
  | "pending"
  | "publishing"
  | "clean"
  | "never"
  | "readonly"
  | "unavailable"
  | "unknown";

export type PublishScreen = {
  kind: PublishKind;
  title: string;
  detail: string;
  /** Texto del botón; null = no se ofrece publicar. */
  actionLabel: string | null;
};

type Options = {
  readOnly: boolean;
  /** Dirección pública de la tienda; null si todavía no existe. */
  storeUrl: string | null;
  nowMs: number;
  timeZone: string;
};

function requestedAt(iso: string | null, timeZone: string): string {
  const ms = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isNaN(ms)
    ? "hace un momento"
    : `las ${timeInZone(ms, timeZone)}`;
}

export function publishScreen(
  status: PublishStatus | null,
  opts: Options,
): PublishScreen {
  if (opts.readOnly) {
    return {
      kind: "readonly",
      title: "Solo lectura",
      detail: "Tu plan no permite publicar ahora.",
      actionLabel: null,
    };
  }
  if (opts.storeUrl === null) {
    return {
      kind: "unavailable",
      title: "Tu tienda aún no está disponible",
      detail:
        "Todavía no tienes dirección pública. Cuando tu tienda esté creada podrás publicar.",
      actionLabel: null,
    };
  }
  if (status === null) {
    return {
      kind: "unknown",
      title: "No pudimos comprobar el estado",
      detail: "Vuelve a intentarlo en un momento.",
      actionLabel: null,
    };
  }
  switch (status.state) {
    case "pending":
      return {
        kind: "pending",
        title: "Tienes cambios sin publicar",
        detail: "Tu tienda todavía muestra la versión anterior.",
        actionLabel: "Publicar cambios",
      };
    case "publishing": {
      const at = requestedAt(status.lastPublishedAt, opts.timeZone);
      return {
        kind: "publishing",
        title: "Publicación solicitada",
        detail: `Pedimos actualizar tu tienda ${at.startsWith("las") ? `a ${at}` : at}. Suele tardar 2 o 3 minutos. No podemos comprobar desde aquí si terminó bien: si pasado ese rato no ves el cambio, vuelve a publicar.`,
        actionLabel: null,
      };
    }
    case "published": {
      const ago =
        status.lastPublishedAt === null
          ? ""
          : agoText(status.lastPublishedAt, opts.nowMs, opts.timeZone);
      const when =
        ago === "" ? "" : ago.startsWith("hace") ? ` ${ago}` : ` el ${ago}`;
      return {
        kind: "clean",
        title: "No tienes cambios por publicar",
        detail: `Última publicación solicitada${when}. Si algo no se ve en tu tienda, puedes volver a publicar.`,
        actionLabel: "Publicar de nuevo",
      };
    }
    default:
      return {
        kind: "never",
        title: "Todavía no hay nada que publicar",
        detail:
          "Cuando cambies productos o datos de tu tienda, podrás publicarlos aquí.",
        actionLabel: null,
      };
  }
}

/** Mensaje inmediato al enviar la solicitud: es lo único que se sabe en ese momento. */
export function requestSentText(nowMs: number, timeZone: string): string {
  return `Solicitud enviada a las ${timeInZone(nowMs, timeZone)}. Aún no está confirmado que tu tienda se haya actualizado.`;
}

/** Fallos al pedir la publicación, con lo que conviene hacer. */
export function publishErrorText(code: string): string {
  switch (code) {
    case "publish_in_progress":
      return "Ya hay una publicación en marcha. Espera unos 3 minutos y revisa tu tienda: no hace falta volver a publicar todavía.";
    case "publish_failed":
      return "No pudimos enviar la solicitud de publicación. Prueba a volver a intentarlo en un momento.";
    case "publish_not_ready":
      return "Tu tienda todavía no tiene dirección pública, así que aún no se puede publicar. Avísanos si ya debería tenerla.";
    case "tenant_read_only":
      return "Tu plan está en solo lectura: no puedes publicar ahora.";
    default:
      return apiErrorText(code);
  }
}

import type {
  AltaItem,
  AltaItemId,
  AltaStatus,
  AltaStepId,
  AltaSummary,
  AltaView,
} from "./api";
import { siteHost } from "./alta-helpers";
import { fmtDate } from "./ui";

/** Pure words and decisions of the alta screen: the API sends codes, this writes the Spanish. */

export const STEP_NUMBER: Record<AltaStepId, number> = {
  catalog: 1,
  web: 2,
  telegram: 3,
  publish: 4,
};

export const STEP_TITLE: Record<AltaStepId, string> = {
  catalog: "Catálogo",
  web: "Dirección web",
  telegram: "Avisos de pedidos (Telegram)",
  publish: "Publicar",
};

/** The title of a light and, when there is something to do, what to do. */
export type ItemText = { title: string; fix: string | null };

type Look = { word: string; dot: string; text: string };

// Tailwind classes are written whole: it cannot see classes built from pieces.
const LOOKS: Record<AltaStatus, Look & { word: string }> = {
  ok: {
    word: "Listo",
    dot: "bg-[var(--color-ok)]",
    text: "text-[var(--color-ok)]",
  },
  warn: {
    word: "Revisa",
    dot: "bg-[var(--color-warn)]",
    text: "text-[var(--color-warn)]",
  },
  missing: {
    word: "Falta",
    dot: "bg-[var(--color-danger)]",
    text: "text-[var(--color-danger)]",
  },
  waiting: {
    word: "Pendiente",
    dot: "bg-[var(--color-ink-soft)]",
    text: "text-[var(--color-ink-soft)]",
  },
};

export function statusLook(status: AltaStatus): Look {
  return LOOKS[status];
}

type Ctx = AltaView["context"];

/** Title and fix for one light. An unknown reason gives the status word and no fix. */
export function itemText(item: AltaItem, ctx: Ctx): ItemText {
  const { id, status, reason } = item;
  const unknown: ItemText = { title: LOOKS[status].word, fix: null };
  const t = (title: string, fix: string | null = null): ItemText => ({
    title,
    fix,
  });

  switch (id) {
    case "catalog_ready":
      if (status === "ok") {
        return t("Hay productos con foto");
      }
      if (reason === "no_products") {
        return t(
          "Falta cargar productos",
          "Abre el inventario y carga al menos un producto con foto.",
        );
      }
      if (reason === "unavailable") {
        return t(
          "No pude comprobar el catálogo ahora",
          "Pulsa «Volver a revisar» en un minuto.",
        );
      }
      return unknown;
    case "site_saved":
      if (status === "ok") {
        return t(
          ctx.site_url
            ? `Web guardada: ${siteHost(ctx.site_url)}`
            : "Web guardada",
        );
      }
      if (reason === "no_site") {
        return t("Falta la dirección web", "Pulsa «Usar esta dirección».");
      }
      if (reason === "not_pages_dev") {
        return t(
          "La web debe terminar en .mimbri.com (o en .pages.dev si ya existía)",
          "Cámbiala en «Más opciones», arriba.",
        );
      }
      return unknown;
    case "turnstile":
      if (status === "ok") return t("Antirrobot listo");
      if (status === "waiting")
        return t("Antirrobot", "Primero guarda la web.");
      if (reason === "not_confirmed") {
        return t(
          "Falta añadir la web al antirrobot",
          "Sigue los 4 pasos y pulsa «Ya lo hice».",
        );
      }
      return unknown;
    case "telegram":
      if (status === "ok") return t("Telegram conectado");
      if (reason === "no_chat") {
        return t(
          "Falta conectar Telegram",
          "Genera el enlace y mándaselo al cliente.",
        );
      }
      return unknown;
    case "billing":
      if (status === "ok") {
        return t(
          ctx.paid_until
            ? `Pago al día hasta ${fmtDate(ctx.paid_until)}`
            : "Pago al día",
        );
      }
      if (reason === "paused") {
        return t("Negocio pausado", "Reactívalo arriba para poder publicar.");
      }
      if (reason === "billing_expired") {
        return t(
          "Pago vencido",
          "Registra el pago en «Registrar un cobro», abajo.",
        );
      }
      return unknown;
    case "site_live":
      if (status === "ok") return t("La web abre bien");
      if (status === "waiting") {
        return t("Web en vivo", "Aún no se ha publicado desde el CRM.");
      }
      if (reason === "site_down") {
        return t(
          "La web no responde",
          "Ábrela para comprobarlo; si sigue sin abrir, vuelve a publicar.",
        );
      }
      return unknown;
  }
}

const SHORT: Partial<Record<AltaItemId, Record<string, string>>> = {
  catalog_ready: {
    no_products: "cargar productos",
    unavailable: "volver a revisar el catálogo",
  },
  site_saved: {
    no_site: "guardar la dirección web",
    not_pages_dev: "cambiar la dirección web",
  },
  turnstile: { not_confirmed: "añadir la web al antirrobot" },
  telegram: { no_chat: "conectar Telegram" },
  billing: {
    paused: "reactivar el negocio",
    billing_expired: "registrar el pago",
  },
  site_live: { site_down: "revisar que la web abra" },
};

/** The short phrase of a problem, for the Publicar notice, the list and Control. */
export function issueShort(issue: {
  item: AltaItemId;
  reason: string | null;
}): string {
  return (
    (issue.reason && SHORT[issue.item]?.[issue.reason]) || "revisar el paso"
  );
}

/** The step to open on screen: the first one that is missing, else the first with a warning. */
export function openStep(view: AltaView): AltaStepId | null {
  return (
    view.steps.find((s) => s.status === "missing")?.id ??
    view.steps.find((s) => s.status === "warn")?.id ??
    null
  );
}

/** «Paso N de 4»: the number of the first step that is not ok; null when all are. */
export function currentStep(view: AltaView): number | null {
  const first = view.steps.find((s) => s.status !== "ok");
  return first ? STEP_NUMBER[first.id] : null;
}

/** Why Publicar is off: only a missing light blocks it. */
export function publishBlock(view: AltaView | null): string | null {
  if (!view) return null;
  for (const s of view.steps) {
    const item = s.items.find((i) => i.status === "missing");
    if (item) {
      return `No se puede publicar: falta el paso ${STEP_NUMBER[s.id]}, ${issueShort(
        {
          item: item.id,
          reason: item.reason ?? null,
        },
      )}`;
    }
  }
  return null;
}

export function firstIssueText(summary: AltaSummary | null): string {
  if (!summary) return "Sin revisar";
  const issue = summary.first_issue;
  if (!issue) return "Todo listo";
  return `Paso ${STEP_NUMBER[issue.step]}: ${issueShort(issue)}`;
}

/** The list/Control badge for a saved summary. */
export function altaBadge(summary: AltaSummary | null): Look {
  if (!summary) return { ...LOOKS.waiting, word: "Sin revisar" };
  if (summary.missing > 0) return LOOKS.missing;
  if (summary.warn > 0) return LOOKS.warn;
  return LOOKS.ok;
}

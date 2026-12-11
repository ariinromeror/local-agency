type PublishStatus =
  "never_published" | "up_to_date" | "pending" | "publishing" | "failed";

export type PublishViewLike = {
  status: PublishStatus;
  published_at: string | null;
  run: {
    publish_id: string;
    status: "queued" | "in_progress" | "success" | "failure";
    started_at: string;
    finished_at: string | null;
    run_url: string | null;
    error: string | null;
  } | null;
};

export type PublishDescription = {
  tone: "ok" | "warn" | "busy" | "error";
  headline: string;
  detail: string | null;
  canPublish: boolean;
  publishLabel: string;
};

export function describePublish(view: PublishViewLike): PublishDescription {
  const detail = null;
  switch (view.status) {
    case "publishing":
      return {
        tone: "busy",
        headline: "Publicando…",
        detail,
        canPublish: false,
        publishLabel: "Publicando…",
      };
    case "failed":
      return {
        tone: "error",
        headline: "La última publicación falló",
        detail,
        canPublish: true,
        publishLabel: "Reintentar publicación",
      };
    case "never_published":
      return {
        tone: "warn",
        headline: "Aún no se ha publicado desde el CRM",
        detail,
        canPublish: true,
        publishLabel: "Primera publicación",
      };
    case "pending":
      return {
        tone: "warn",
        headline: "Hay cambios sin publicar",
        detail,
        canPublish: true,
        publishLabel: "Publicar tienda",
      };
    default:
      return {
        tone: "ok",
        headline: "Tienda al día",
        detail,
        canPublish: true,
        publishLabel: "Publicar de nuevo",
      };
  }
}

export function relativeTime(iso: string, now: Date): string {
  const diff = Math.max(0, now.getTime() - Date.parse(iso));
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  return `hace ${Math.floor(h / 24)} d`;
}

const PUBLISH_ERRORS: [string, string][] = [
  ["already_publishing", "Ya hay una publicación en curso"],
  ["publish_blocked_billing", "Este negocio está pausado por pago"],
  [
    "publish_blocked_site_url",
    "La web debe terminar en .mimbri.com (o en .pages.dev si ya existía)",
  ],
  ["publish_blocked_no_telegram", "Falta conectar el Telegram del dueño"],
  ["publish_blocked_catalog_empty", "Añade al menos un producto activo"],
  [
    "publish_not_configured",
    "La publicación aún no está configurada (faltan claves de GitHub)",
  ],
];

export function publishErrorMessage(err: unknown): string | null {
  if (!(err instanceof Error)) return null;
  const hit = PUBLISH_ERRORS.find(([code]) => err.message.includes(code));
  return hit ? hit[1] : null;
}

export function badgeText(
  pending: boolean,
  runStatus: string | null,
): string | null {
  if (runStatus === "queued" || runStatus === "in_progress") {
    return "Publicando…";
  }
  return pending ? "Con cambios" : null;
}

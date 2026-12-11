/** Etiquetas en español para valores internos (API sigue en inglés). */

export function estadoLabel(status: string): string {
  switch (status) {
    case "trialing":
      return "En prueba";
    case "active":
      return "Activo";
    case "paused":
      return "Pausado";
    case "canceled":
      return "Cancelado";
    default:
      return status;
  }
}

export function canalLabel(channel: string): string {
  switch (channel) {
    case "telegram_ops":
      return "Telegram + WhatsApp (link)";
    case "whatsapp_cloud":
      return "WhatsApp Cloud (Meta)";
    default:
      return channel;
  }
}

export function entregaLabel(method: string): string {
  switch (method) {
    case "pickup":
      return "Solo recogida";
    case "delivery":
      return "Solo entrega";
    case "both":
      return "Recogida y entrega";
    default:
      return method;
  }
}

export function estadoClass(status: string): string {
  if (status === "paused" || status === "canceled")
    return "text-[var(--color-danger)]";
  if (status === "trialing") return "text-[var(--color-warn)]";
  return "text-[var(--color-ok)]";
}

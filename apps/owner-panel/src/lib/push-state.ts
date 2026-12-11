/** Qué muestra la tarjeta «Recibe avisos de tus pedidos». Lógica pura: sin DOM ni red. */

export type PushView =
  | "instalar-iphone"
  | "instalar-android"
  | "activar"
  | "activo"
  | "denegado"
  | "sin-soporte"
  | "no-disponible";

export type PushViewInput = {
  /** iPhone o iPad (el aviso solo llega con la app instalada en la pantalla de inicio). */
  ios: boolean;
  /** El panel está abierto como app instalada. */
  standalone: boolean;
  /** El navegador sabe de service workers y de push. */
  soportaPush: boolean;
  permiso: NotificationPermission | "unsupported";
  /** Este aparato ya tiene una suscripción. */
  suscrito: boolean;
  /** El navegador ofreció instalar (`beforeinstallprompt`, Android y Chrome). */
  puedeInstalar: boolean;
  /** El servidor tiene la clave de avisos (`GET /push/config` respondió). */
  configurado: boolean;
};

/** Orden fijo de prioridad: lo primero que se cumpla manda. */
export function pushView(i: PushViewInput): PushView {
  if (i.ios && !i.standalone) return "instalar-iphone";
  if (!i.soportaPush) return "sin-soporte";
  if (!i.configurado) return "no-disponible";
  if (i.permiso === "denied") return "denegado";
  if (i.permiso === "granted" && i.suscrito) return "activo";
  if (!i.standalone && i.puedeInstalar) return "instalar-android";
  return "activar";
}

export type PushButton = "instalar" | "activar" | "probar" | "desactivar";

/** Los textos de cada vista (y los pasos, si los tiene). */
export const PUSH_COPY: Record<PushView, { text: string; steps?: string[] }> = {
  "instalar-iphone": {
    text: "En iPhone los avisos solo llegan si instalas el panel en tu pantalla de inicio (necesitas iOS 16.4 o más nuevo).",
    steps: [
      "Toca el botón Compartir de Safari.",
      "Elige «Añadir a pantalla de inicio».",
      "Abre el panel desde el ícono nuevo y entra con tu código allí.",
      "Vuelve a esta tarjeta y toca «Activar avisos».",
    ],
  },
  "instalar-android": {
    text: "Instala el panel para usarlo como una app. Los avisos también funcionan sin instalar: puedes activarlos ahora.",
  },
  activar: {
    text: "Activa los avisos y el celular te avisa cuando llegue un pedido, aunque tengas el panel cerrado.",
  },
  activo: {
    text: "Los avisos están activos en este equipo. Te llegará «Nuevo pedido» con cada pedido.",
  },
  denegado: {
    text: "Bloqueaste los avisos de este panel. Para activarlos, permite las notificaciones en Ajustes del teléfono (o en los permisos del sitio, el candado junto a la dirección) y vuelve aquí.",
  },
  "sin-soporte": {
    text: "Este navegador no recibe avisos. Usa Chrome o Safari actualizado.",
  },
  "no-disponible": {
    text: "Los avisos todavía no están listos. Vuelve a intentarlo más tarde.",
  },
};

/** Qué botones se muestran en cada vista, en orden. */
export function pushButtons(view: PushView): PushButton[] {
  switch (view) {
    case "instalar-android":
      return ["instalar", "activar"];
    case "activar":
      return ["activar"];
    case "activo":
      return ["probar", "desactivar"];
    default:
      return [];
  }
}

/** Ayuda para el iPhone: el aviso llega, pero iOS decide tono y vista previa. */
export function iosSoundHelp(): string[] {
  return [
    "Si el aviso no suena o sale sin detalle:",
    "1. Ajustes → Notificaciones → Mi panel.",
    "2. Activa Sonidos, Pantalla bloqueada y Banners.",
    "3. Quita Concentración o deja pasar a Mi panel.",
    "Para ver el pedido con el teléfono bloqueado: Ajustes → Notificaciones → Mostrar vistas previas → Siempre.",
    "El tono lo pone iOS: una web instalada no puede usar otro.",
  ];
}

/** La ayuda se muestra solo en iPhone, con los avisos ya activos. */
export function pushHelpFor(i: { ios: boolean; granted: boolean }): string[] {
  return i.ios && i.granted ? iosSoundHelp() : [];
}

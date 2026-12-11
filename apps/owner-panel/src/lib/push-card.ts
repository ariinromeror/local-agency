import { apiErrorText, OwnerApiError, ownerFetch } from "./api";
import { byId, el } from "./panel-common";
import { disableAlerts, enableAlerts } from "./push-client";
import {
  PUSH_COPY,
  pushButtons,
  pushHelpFor,
  pushView,
  type PushButton,
} from "./push-state";
import type { Me } from "./shell";

/** El aviso de instalación que Chrome y Android ofrecen (`beforeinstallprompt`). */
type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};

const BUTTON_IDS: Record<PushButton, string> = {
  instalar: "push-install",
  activar: "push-enable",
  probar: "push-test",
  desactivar: "push-disable",
};

/** Tarjeta «Recibe avisos de tus pedidos» de Inicio. `show` se llama en cada carga. */
export function initPushCard(): { show(me: Me): void } {
  const text = byId("push-text");
  const steps = byId("push-steps");
  const status = byId("push-status");
  const help = byId("push-help");
  const buttons = Object.fromEntries(
    (Object.keys(BUTTON_IDS) as PushButton[]).map((key) => [
      key,
      byId<HTMLButtonElement>(BUTTON_IDS[key]),
    ]),
  ) as Record<PushButton, HTMLButtonElement>;

  let installPrompt: InstallPrompt | null = null;
  /** `null` = todavía no se sabe; el servidor dice si tiene la clave de avisos. */
  let configured: boolean | null = null;
  let busy = false;

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event as InstallPrompt;
    void paint();
  });
  window.addEventListener("appinstalled", () => {
    installPrompt = null;
    void paint();
  });

  async function checkConfigured(): Promise<boolean> {
    if (configured !== null) return configured;
    try {
      await ownerFetch("/push/config");
      configured = true;
    } catch (err) {
      // Solo un «no está listo» del servidor es definitivo; sin red se vuelve a intentar.
      if (err instanceof OwnerApiError && err.code === "push_unavailable") {
        configured = false;
      }
      return false;
    }
    return configured;
  }

  async function paint(): Promise<void> {
    const soportaPush =
      "serviceWorker" in navigator &&
      "PushManager" in window &&
      "Notification" in window;
    const registration = soportaPush
      ? await navigator.serviceWorker.getRegistration()
      : undefined;
    const suscrito = registration
      ? (await registration.pushManager.getSubscription()) !== null
      : false;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const view = pushView({
      ios,
      standalone:
        matchMedia("(display-mode: standalone)").matches ||
        (navigator as Navigator & { standalone?: boolean }).standalone === true,
      soportaPush,
      permiso:
        "Notification" in window ? Notification.permission : "unsupported",
      suscrito,
      puedeInstalar: installPrompt !== null,
      configurado: soportaPush ? await checkConfigured() : true,
    });
    const copy = PUSH_COPY[view];
    text.textContent = copy.text;
    steps.replaceChildren(...(copy.steps ?? []).map((s) => el("li", "", s)));
    steps.hidden = !copy.steps;
    const helpLines = pushHelpFor({ ios, granted: view === "activo" });
    help.replaceChildren(...helpLines.map((line) => el("p", "", line)));
    help.hidden = helpLines.length === 0;
    const visible = new Set(pushButtons(view));
    for (const key of Object.keys(buttons) as PushButton[]) {
      buttons[key].hidden = !visible.has(key);
      buttons[key].disabled = busy;
    }
  }

  async function run(
    action: () => Promise<string | void>,
    failText = "No pudimos hacerlo. Vuelve a intentarlo.",
  ): Promise<void> {
    if (busy) return;
    busy = true;
    status.textContent = "";
    await paint();
    try {
      const done = await action();
      status.textContent = done ?? "";
    } catch (err) {
      status.textContent =
        err instanceof OwnerApiError ? apiErrorText(err.code) : failText;
    } finally {
      busy = false;
      await paint();
    }
  }

  buttons.activar.addEventListener("click", () => void run(enableAlerts));
  buttons.desactivar.addEventListener(
    "click",
    () => void run(() => disableAlerts()),
  );
  buttons.instalar.addEventListener("click", () => {
    const prompt = installPrompt;
    if (!prompt) return;
    void run(async () => {
      await prompt.prompt();
      await prompt.userChoice;
      installPrompt = null;
    });
  });
  buttons.probar.addEventListener(
    "click",
    () =>
      void run(async () => {
        const registration = await navigator.serviceWorker.ready;
        await registration.showNotification("Aviso de prueba", {
          body: "Así te avisaremos cuando llegue un pedido.",
          tag: "prueba",
          icon: "/icon-192.png",
          data: { url: "/pedidos" },
        });
        return "Debería salirte un aviso ahora. Esto comprueba el permiso de este equipo; con un pedido real verás el aviso completo.";
      }),
  );

  return {
    show(me: Me): void {
      void me;
      void paint();
    },
  };
}

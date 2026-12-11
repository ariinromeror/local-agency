import {
  fetchProvisioning,
  patchTenant,
  telegramStart,
  type ProvisioningPayload,
} from "./api";
import { clientTelegramMessage, type TelegramTarget } from "./client-message";
import { copyWithFeedback, el, errorAmigable } from "./ui";

/** After «Generar enlace» the sheet asks every 5 s whether the owner pressed «Iniciar»... */
export const TELEGRAM_POLL_MS = 5_000;
/** ...for 10 minutes; after that it asks the person to reload the page. */
export const TELEGRAM_POLL_LIMIT_MS = 600_000;

/** Milliseconds until the next check, or null once the 10 minutes are over. */
export function nextPollDelay(startedAt: number, now: number): number | null {
  return now - startedAt < TELEGRAM_POLL_LIMIT_MS ? TELEGRAM_POLL_MS : null;
}

/** What the checklist says about the owner's chat, and when that step was last touched. */
export type ChatMark = { connected: boolean; stamp: string | null };

export function chatMark(payload: ProvisioningPayload): ChatMark {
  const step = payload.provisioning.steps.find(
    (s) => s.id === "telegram_chat_id",
  );
  return {
    connected: payload.telegram_connected,
    stamp: step?.updated_at ?? null,
  };
}

/**
 * True once the owner has pressed «Iniciar» on the link made after `before`. With «Cambiar chat»
 * the business is already connected, so "connected" alone proves nothing: the chat step must have
 * been touched again (the webhook marks it every time a link is redeemed).
 */
export function chatChangedSince(before: ChatMark, now: ChatMark): boolean {
  if (!now.connected) return false;
  return !before.connected || now.stamp !== before.stamp;
}

export type TelegramPanel = {
  /** Say whether the business has a chat connected, without cutting a wait in progress. */
  setConnected(connected: boolean): void;
};

type Links = { personal: string; group: string; expires_at: string };

/**
 * The Telegram step of the alta: who receives the orders (group or owner alone), the client's
 * name, «Generar enlace», the ready-to-send message for the client and the wait for their
 * «Iniciar». `onConnected` fires once when the wait ends, so the alta can be reviewed again.
 */
export function createTelegramPanel(
  tenantId: string,
  opts: {
    store: () => { storeName: string; ownerName: string | null };
    onConnected: () => void;
  },
): TelegramPanel {
  const startBox = el<HTMLElement>("tg-start");
  const connectedBox = el<HTMLElement>("tg-connected");
  const linksBox = el<HTMLElement>("tg-links");
  const message = el<HTMLTextAreaElement>("tg-message");
  const owner = el<HTMLInputElement>("tg-owner");
  const personalRadio = el<HTMLInputElement>("tg-kind-personal");
  const waiting = el<HTMLElement>("tg-waiting");
  const msg = el<HTMLElement>("tg-msg");

  let connected = false;
  let links: Links | null = null;
  let pending: { startedAt: number; before: ChatMark } | null = null;
  let timer: number | undefined;

  /** The client's name comes with the first review; never over what is being typed. */
  function fillOwner(): void {
    if (document.activeElement === owner || owner.value.trim() !== "") return;
    owner.value = opts.store().ownerName ?? "";
  }
  fillOwner();

  const kind = (): TelegramTarget =>
    personalRadio.checked ? "personal" : "group";

  function paint(): void {
    const waitingNow = pending !== null;
    startBox.classList.toggle("hidden", waitingNow || connected);
    connectedBox.classList.toggle("hidden", waitingNow || !connected);
    linksBox.classList.toggle("hidden", !waitingNow);
  }

  function renderMessage(): void {
    if (links === null) return;
    message.value = clientTelegramMessage({
      kind: kind(),
      ownerName: owner.value,
      storeName: opts.store().storeName,
      link: kind() === "group" ? links.group : links.personal,
      expiresAt: links.expires_at,
    });
  }

  function endWait(): void {
    window.clearTimeout(timer);
    pending = null;
  }

  function schedule(): void {
    window.clearTimeout(timer);
    if (pending === null) return;
    const delay = nextPollDelay(pending.startedAt, Date.now());
    if (delay === null) {
      waiting.textContent = "¿Ya lo abrió? Recarga la página para comprobarlo.";
      return;
    }
    timer = window.setTimeout(async () => {
      try {
        const next = await fetchProvisioning(tenantId);
        if (pending && chatChangedSince(pending.before, chatMark(next))) {
          endWait();
          connected = true;
          paint();
          opts.onConnected();
          return;
        }
      } catch {
        // One failed check is not news for the client: ask again on the next tick.
      }
      schedule();
    }, delay);
  }

  async function generate(): Promise<void> {
    msg.textContent = "";
    try {
      const data = await telegramStart(tenantId);
      links = { ...data.links, expires_at: data.expires_at };
      renderMessage();
      waiting.textContent = "Esperando a que el cliente lo abra…";
      pending = { startedAt: Date.now(), before: chatMark(data.provisioning) };
      paint();
      schedule();
    } catch (e) {
      msg.textContent = errorAmigable(e);
    }
  }

  el<HTMLButtonElement>("btn-prov-telegram").addEventListener("click", () => {
    void generate();
  });
  el<HTMLButtonElement>("btn-tg-change").addEventListener("click", () => {
    void generate();
  });
  for (const id of ["tg-kind-group", "tg-kind-personal"]) {
    el<HTMLInputElement>(id).addEventListener("change", renderMessage);
  }
  owner.addEventListener("change", async () => {
    msg.textContent = "";
    try {
      await patchTenant(tenantId, { owner_name: owner.value.trim() });
      renderMessage();
    } catch (e) {
      msg.textContent = errorAmigable(e);
    }
  });

  function wireCopy(buttonId: string, text: () => string): void {
    const button = el<HTMLButtonElement>(buttonId);
    button.addEventListener("click", async () => {
      try {
        await copyWithFeedback(button, text());
      } catch (e) {
        msg.textContent = errorAmigable(e);
      }
    });
  }
  wireCopy("btn-tg-copy-message", () => message.value);
  wireCopy("btn-tg-copy-link", () =>
    links === null ? "" : kind() === "group" ? links.group : links.personal,
  );

  paint();
  return {
    setConnected(next: boolean): void {
      connected = next;
      fillOwner();
      paint();
    },
  };
}

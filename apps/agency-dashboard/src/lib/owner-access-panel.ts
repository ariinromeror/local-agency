import {
  changeOwnerEmail,
  fetchOwnerAccess,
  grantOwnerAccess,
  type OwnerAccess,
} from "./api";
import { copyWithFeedback, el, errorAmigable } from "./ui";

const OWNER_TEXT = new Map<string, string>([
  ["invalid_owner_email", "Ese correo no parece válido. Revísalo."],
  [
    "owner_email_in_use",
    "Ese correo ya tiene acceso a otro negocio. Usa otro correo.",
  ],
]);

/** The text for an error of this section; anything it does not know uses the page's general one. */
export function ownerErrorText(err: unknown): string {
  const own = err instanceof Error ? OWNER_TEXT.get(err.message) : undefined;
  return own ?? errorAmigable(err);
}

export function ownerAccessSentence(panelUrl: string, email: string): string {
  return `El dueño entra en ${panelUrl} con su correo: ${email}.`;
}

/** The same email once spaces and capitals are ignored (the API does the same). */
export function isSameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export function ownerChangeConfirmText(
  oldEmail: string,
  newEmail: string,
): string {
  return `¿Cambiar el correo del dueño a ${newEmail.trim().toLowerCase()}? ${oldEmail} dejará de entrar al panel en menos de un minuto.`;
}

/**
 * «Acceso al panel del dueño» in the business page: without an owner, a field for the email and
 * «Dar acceso al panel»; with one, where and with which email the owner enters, and «Copiar
 * enlace». Every text that comes from the server goes in with `textContent`, never as HTML.
 */
export async function initOwnerAccessPanel(tenantId: string): Promise<void> {
  const loading = el<HTMLElement>("owner-loading");
  const form = el<HTMLFormElement>("owner-form");
  const input = el<HTMLInputElement>("owner-email");
  const submit = el<HTMLButtonElement>("btn-owner-grant");
  const have = el<HTMLElement>("owner-have");
  const sentence = el<HTMLElement>("owner-sentence");
  const copy = el<HTMLButtonElement>("btn-owner-copy");
  const msg = el<HTMLElement>("owner-msg");
  const change = el<HTMLButtonElement>("btn-owner-change");
  const changeForm = el<HTMLFormElement>("owner-change-form");
  const newEmail = el<HTMLInputElement>("owner-new-email");
  const changeSave = el<HTMLButtonElement>("btn-owner-change-save");
  const changeCancel = el<HTMLButtonElement>("btn-owner-change-cancel");

  let panelUrl = "";
  let currentEmail = "";

  function paint(access: OwnerAccess): void {
    panelUrl = access.panel_url;
    currentEmail = access.email ?? "";
    loading.classList.add("hidden");
    const owned = access.email !== null;
    form.classList.toggle("hidden", owned);
    have.classList.toggle("hidden", !owned);
    changeForm.classList.add("hidden");
    sentence.textContent = owned
      ? ownerAccessSentence(access.panel_url, access.email ?? "")
      : "";
  }

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    msg.textContent = "";
    submit.disabled = true;
    try {
      const out = await grantOwnerAccess(tenantId, input.value);
      paint({ email: out.email, panel_url: out.panel_url });
    } catch (e) {
      msg.textContent = ownerErrorText(e);
    } finally {
      submit.disabled = false;
    }
  });

  change.addEventListener("click", () => {
    msg.textContent = "";
    have.classList.add("hidden");
    changeForm.classList.remove("hidden");
    newEmail.value = "";
    newEmail.focus();
  });

  changeCancel.addEventListener("click", () => {
    msg.textContent = "";
    changeForm.classList.add("hidden");
    have.classList.remove("hidden");
  });

  changeForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    msg.textContent = "";
    if (changeSave.disabled) return;
    if (isSameEmail(currentEmail, newEmail.value)) {
      msg.textContent = "Ese ya es el correo del dueño.";
      return;
    }
    if (!window.confirm(ownerChangeConfirmText(currentEmail, newEmail.value))) {
      return;
    }
    changeSave.disabled = true;
    try {
      const out = await changeOwnerEmail(tenantId, newEmail.value);
      paint({ email: out.email, panel_url: out.panel_url });
    } catch (e) {
      msg.textContent = ownerErrorText(e);
    } finally {
      changeSave.disabled = false;
    }
  });

  copy.addEventListener("click", async () => {
    msg.textContent = "";
    try {
      await copyWithFeedback(copy, panelUrl);
    } catch (e) {
      msg.textContent = errorAmigable(e);
    }
  });

  try {
    paint(await fetchOwnerAccess(tenantId));
  } catch (e) {
    loading.classList.add("hidden");
    msg.textContent = ownerErrorText(e);
  }
}

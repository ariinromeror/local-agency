import {
  deleteTenant,
  fetchDeleteSummary,
  type AgencyTenant,
  type DeleteSummary,
} from "./api";
import {
  canDelete,
  deleteDoneNotice,
  deleteTenantErrorText,
  nameMatches,
  tenantSummaryText,
} from "./tenant-delete-view";
import { el } from "./ui";

export type DangerZone = { update(t: AgencyTenant): void };

/** La tarjeta «Zona de peligro» de la ficha: borrar el negocio con confirmación por nombre. */
export function initTenantDelete(tenantId: string): DangerZone {
  const button = el<HTMLButtonElement>("btn-delete-tenant");
  const hint = el<HTMLElement>("delete-tenant-hint");
  const dialog = el<HTMLDialogElement>("delete-tenant-dialog");
  const summaryBox = el<HTMLElement>("delete-tenant-summary");
  const nameBox = el<HTMLElement>("delete-tenant-name");
  const input = el<HTMLInputElement>("delete-tenant-confirm");
  const confirmBtn = el<HTMLButtonElement>("btn-delete-tenant-confirm");
  const cancelBtn = el<HTMLButtonElement>("btn-delete-tenant-cancel");
  const msg = el<HTMLElement>("delete-tenant-msg");

  let current: AgencyTenant | null = null;
  let summary: DeleteSummary | null = null;
  let busy = false;
  let finished = false;

  function say(text: string, ok: boolean | null): void {
    msg.textContent = text;
    msg.className =
      "mt-3 min-h-6 text-sm font-semibold " +
      (ok === null
        ? "text-[var(--color-ink-soft)]"
        : ok
          ? "text-[var(--color-ok)]"
          : "text-[var(--color-danger)]");
  }

  function paintConfirm(): void {
    confirmBtn.disabled =
      busy ||
      finished ||
      summary === null ||
      !nameMatches(input.value, summary.name);
    input.disabled = busy || finished;
    cancelBtn.textContent = finished ? "Volver a la lista" : "Cancelar";
  }

  function goToList(): void {
    window.location.assign("/");
  }

  async function open(): Promise<void> {
    if (!current || busy) return;
    const verdict = canDelete(current);
    if (!verdict.ok) return;
    summary = null;
    finished = false;
    input.value = "";
    summaryBox.textContent = "Mirando qué se perdería…";
    nameBox.textContent = current.name;
    say("", null);
    paintConfirm();
    dialog.showModal();
    input.focus();
    try {
      summary = await fetchDeleteSummary(tenantId);
      summaryBox.textContent = `Se borran para siempre: ${tenantSummaryText(summary)}.`;
      nameBox.textContent = summary.name;
    } catch (e) {
      summaryBox.textContent = "";
      say(deleteTenantErrorText(e instanceof Error ? e.message : ""), false);
    }
    paintConfirm();
  }

  async function confirm(): Promise<void> {
    if (confirmBtn.disabled || !summary) return;
    busy = true;
    paintConfirm();
    say("Borrando…", null);
    try {
      const result = await deleteTenant(tenantId, input.value.trim());
      busy = false;
      const notice = deleteDoneNotice(result);
      if (notice === null) {
        goToList();
        return;
      }
      finished = true;
      say(notice, false);
    } catch (e) {
      busy = false;
      say(deleteTenantErrorText(e instanceof Error ? e.message : ""), false);
    }
    paintConfirm();
  }

  button.addEventListener("click", () => void open());
  input.addEventListener("input", paintConfirm);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void confirm();
    }
  });
  confirmBtn.addEventListener("click", () => void confirm());
  cancelBtn.addEventListener("click", () => {
    if (finished) goToList();
    else dialog.close();
  });
  // Escape no cierra el cuadro mientras se borra, ni después: ya no hay nada que cancelar.
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
    else if (finished) {
      e.preventDefault();
      goToList();
    }
  });

  return {
    update(t) {
      current = t;
      const verdict = canDelete(t);
      button.disabled = !verdict.ok;
      hint.textContent = verdict.ok ? "" : verdict.reason;
    },
  };
}

import { OwnerApiError } from "./api";
import {
  applyFailure,
  byId,
  classifyError,
  initBands,
  startAutoRefresh,
  type Flags,
} from "./panel-common";
import { fetchPublishStatus, publishStore } from "./publish-data";
import { announcePublishState } from "./publish-dot";
import type { PublishStatus } from "./publish-state";
import {
  publishErrorText,
  publishScreen,
  requestSentText,
} from "./publish-view";
import { businessZone, loadMe, type Me } from "./shell";

/**
 * Pantalla Publicar: el estado general de la tienda y el único botón que pide publicar
 * (`POST /publish`, el mismo de siempre). El sistema no confirma que la publicación terminó bien:
 * la pantalla distingue «solicitud enviada» de lo que de verdad se puede comprobar.
 */
export async function initPublicar(): Promise<void> {
  const title = byId("pub-title");
  const detail = byId("pub-detail");
  const action = byId<HTMLButtonElement>("pub-action");
  const sent = byId("pub-sent");
  const errorBox = byId("pub-error");
  const viewStore = byId<HTMLAnchorElement>("pub-view-store");

  let me: Me | null = null;
  let status: PublishStatus | null = null;
  let attempted = false;
  let loaded = false;
  let loading = false;
  let sending = false;
  let sentNote: string | null = null;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());

  const zone = (): string =>
    me ? businessZone(me) : Intl.DateTimeFormat().resolvedOptions().timeZone;

  function render(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly && !flags.blocked);
    if (!attempted) {
      title.textContent = "Cargando…";
      detail.textContent = "";
      action.hidden = true;
      return;
    }
    const screen = publishScreen(status, {
      readOnly: flags.readOnly,
      // Sin negocio cargado todavía no se sabe si hay tienda: no se afirma que falte.
      storeUrl: me ? me.tenant.storeUrl : "",
      nowMs: Date.now(),
      timeZone: zone(),
    });
    title.textContent = screen.title;
    detail.textContent = screen.detail;
    action.hidden = screen.actionLabel === null;
    action.textContent = sending
      ? "Enviando solicitud…"
      : (screen.actionLabel ?? "");
    action.disabled = sending || flags.offline;
    action.classList.toggle("btn-primary", screen.kind === "pending");
    sent.hidden = !(sentNote !== null && status?.state === "publishing");
    sent.textContent = sentNote ?? "";
    const storeUrl = me?.tenant.storeUrl ?? null;
    viewStore.hidden = storeUrl === null;
    if (storeUrl !== null) viewStore.href = storeUrl;
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    attempted = true;
    try {
      if (navigator.onLine === false) {
        flags.offline = true;
        return;
      }
      me = await loadMe(loaded);
      status = await fetchPublishStatus();
      flags.offline = false;
      flags.blocked = false;
      flags.readOnly = me.readOnly;
      loaded = true;
      bands.setError(null);
      if (status.state !== "publishing") sentNote = null;
      announcePublishState(
        status.state === "pending" &&
          !me.readOnly &&
          me.tenant.storeUrl !== null,
      );
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      applyFailure(failure, flags, bands);
    } finally {
      loading = false;
      render();
    }
  }

  action.addEventListener("click", async () => {
    if (sending) return;
    sending = true;
    errorBox.hidden = true;
    render();
    try {
      await publishStore();
      sentNote = requestSentText(Date.now(), zone());
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind !== "unauthorized") {
        errorBox.textContent = publishErrorText(
          err instanceof OwnerApiError ? err.code : "request_failed",
        );
        errorBox.hidden = false;
      }
    } finally {
      sending = false;
    }
    // Se vuelve a preguntar el estado: así se ve «Publicación solicitada» (o por qué no).
    await load();
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  startAutoRefresh(() => void load());
  await load();
}

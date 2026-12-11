import { renderItems, renderSiteStep, statusBadge } from "./alta-render";
import { currentStep, openStep } from "./alta-view";
import {
  advanceProvisioning,
  checkAlta,
  confirmAlta,
  patchTenant,
  type AgencyTenant,
  type AltaStepId,
  type AltaView,
} from "./api";
import { relativeTime } from "./publish-view";
import { createTelegramPanel } from "./telegram-panel";
import { copyWithFeedback, el, errorAmigable } from "./ui";

const STEP_IDS: AltaStepId[] = ["catalog", "web", "telegram", "publish"];

/**
 * The «Alta de la tienda» section: reviews live (`refresh`), paints the 4 steps and wires their
 * buttons. The API decides what is Listo / Revisa / Falta; this only shows it and asks again
 * after each action.
 */
export function createAltaPanel(
  tenantId: string,
  opts: {
    slug: string;
    onView: (view: AltaView) => void;
    onTenant: (t: AgencyTenant) => void;
  },
): { refresh(): Promise<void> } {
  let calls = 0; // an older answer never overwrites a newer one
  let view: AltaView | null = null;
  let lastOpen: AltaStepId | null | undefined; // undefined until the first view
  let detailShown = false;

  const checkButton = el<HTMLButtonElement>("btn-alta-check");
  const checked = el<HTMLElement>("alta-checked");
  const message = el<HTMLElement>("alta-msg");
  const siteMsg = el<HTMLElement>("site-msg");

  const telegram = createTelegramPanel(tenantId, {
    store: () => ({
      storeName: view?.context.store_name ?? "",
      ownerName: view?.context.owner_name ?? null,
    }),
    onConnected: () => void refresh(),
  });

  function paintVisibility(v: AltaView): void {
    const complete = currentStep(v) === null;
    if (!complete) detailShown = false;
    const hide = complete && !detailShown;
    el<HTMLElement>("alta-done").classList.toggle("hidden", !hide);
    el<HTMLElement>("alta-head").classList.toggle("hidden", hide);
    el<HTMLElement>("alta-body").classList.toggle("hidden", hide);
  }

  function paint(v: AltaView): void {
    view = v;
    const now = currentStep(v);
    el<HTMLElement>("alta-step-now").textContent =
      now === null ? "Alta completa" : `Paso ${now} de 4`;
    checked.textContent = `revisado ${relativeTime(v.checked_at, new Date())}`;
    message.textContent = "";
    for (const step of v.steps) {
      el<HTMLElement>(`alta-step-status-${step.id}`).replaceChildren(
        statusBadge(step.status),
      );
      renderItems(
        el<HTMLElement>(`alta-items-${step.id}`),
        step.items,
        v.context,
      );
    }
    const turnstile = v.steps
      .flatMap((s) => s.items)
      .find((i) => i.id === "turnstile");
    renderSiteStep(v.context, opts.slug, turnstile?.status);
    const chat = v.steps
      .flatMap((s) => s.items)
      .find((i) => i.id === "telegram");
    telegram.setConnected(chat?.status === "ok");

    const open = openStep(v);
    if (lastOpen === undefined || open !== lastOpen) {
      for (const id of STEP_IDS) {
        el<HTMLDetailsElement>(`alta-step-${id}`).open = id === open;
      }
    }
    lastOpen = open;
    paintVisibility(v);
    opts.onView(v);
  }

  /**
   * Runs a call that answers with a fresh view; only the newest call paints. A failure keeps the
   * last view: it goes to `onError` (next to the control that asked) or, for a plain review, under
   * the header. Publicar is not turned off by it.
   */
  async function run(
    call: () => Promise<AltaView>,
    onError?: (e: unknown) => void,
  ): Promise<void> {
    const mine = ++calls;
    checkButton.disabled = true;
    checked.textContent = "Revisando…";
    try {
      const next = await call();
      if (mine === calls) paint(next);
    } catch (e) {
      if (mine === calls) {
        if (onError) onError(e);
        else
          message.textContent = `No pude revisar el alta: ${errorAmigable(e)}`;
        checked.textContent = view
          ? `revisado ${relativeTime(view.checked_at, new Date())}`
          : "sin revisar";
      }
    } finally {
      if (mine === calls) checkButton.disabled = false;
    }
  }

  function refresh(): Promise<void> {
    return run(() => checkAlta(tenantId));
  }

  checkButton.addEventListener("click", () => void refresh());
  el<HTMLButtonElement>("btn-alta-detail").addEventListener("click", () => {
    detailShown = true;
    if (view) paintVisibility(view);
  });

  el<HTMLButtonElement>("btn-site-use").addEventListener("click", async () => {
    siteMsg.textContent = "";
    try {
      const site = el<HTMLInputElement>("site-proposal").value.trim();
      const t = await patchTenant(tenantId, { site_url: site });
      await advanceProvisioning(tenantId, {
        step: "site_url",
        status: "done",
        site_url: site,
      });
      opts.onTenant(t);
      await refresh();
    } catch (e) {
      siteMsg.textContent = errorAmigable(e);
    }
  });

  const setTurnstile = (done: boolean) => () => {
    siteMsg.textContent = "";
    void run(
      () => confirmAlta(tenantId, "turnstile", done),
      (e) => {
        siteMsg.textContent = errorAmigable(e);
      },
    );
  };
  el<HTMLButtonElement>("btn-turnstile-done").addEventListener(
    "click",
    setTurnstile(true),
  );
  el<HTMLButtonElement>("btn-turnstile-undo").addEventListener(
    "click",
    setTurnstile(false),
  );

  const hostCopy = el<HTMLButtonElement>("btn-site-host-copy");
  hostCopy.addEventListener("click", () => {
    copyWithFeedback(
      hostCopy,
      el<HTMLElement>("site-host").textContent ?? "",
    ).catch((e: unknown) => {
      siteMsg.textContent = errorAmigable(e);
    });
  });

  return { refresh };
}

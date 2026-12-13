import { createAltaPanel } from "./alta-panel";
import { publishBlock } from "./alta-view";
import { initOwnerAccessPanel } from "./owner-access-panel";
import { initRestaurantCard } from "./restaurant-card-panel";
import { initTenantDelete, type DangerZone } from "./tenant-delete-app";
import { createPaymentKey } from "./payment-key";
import {
  fetchPayments,
  fetchPlans,
  fetchPublish,
  fetchTenants,
  fetchUsage,
  fetchVerticals,
  patchTenant,
  registerPayment,
  setStoreDomain,
  startPublish,
  type AgencyPayment,
  type AgencyTenant,
  type AltaView,
  type PublishView,
} from "./api";
import {
  describePublish,
  publishErrorMessage,
  relativeTime,
} from "./publish-view";
import {
  domainButtonLabel,
  domainDoneText,
  domainErrorFromError,
  isMimbriUrl,
  suggestLabel,
} from "./domain-panel";
import { fillLook, lookPatch, readLook, toggleLook } from "./look-picker";
import { initPhonePreview, lookWithPhoneHtml } from "./phone-preview";
import { canalLabel, entregaLabel, estadoLabel } from "./labels";
import { parseQuota, photoQuotaText } from "./photo-quota";
import { mediaLine, usageLine } from "./usage-view";
import {
  el,
  errorAmigable,
  escapeHtml,
  fmtDate,
  nameSavedText,
  safeHttpUrl,
} from "./ui";

/** The theme a store is published with when it has none chosen. */
const DEFAULT_THEME_ID = "apple-light";

/** Tope de fotos que trae un negocio nuevo (la base lo pone igual). */
const DEFAULT_PHOTO_QUOTA = 300;

/** Lo que la ficha recuerda del peso: tope guardado y fotos que ya usa (null = no se pudo leer). */
let photoQuota = DEFAULT_PHOTO_QUOTA;
let photosUsed: number | null = null;

function paintQuota(): void {
  el<HTMLElement>("photo-quota-text").textContent =
    photosUsed === null
      ? `Tope: ${photoQuota} fotos`
      : photoQuotaText(photosUsed, photoQuota);
}

async function loadUsage(tenantId: string): Promise<void> {
  const line = el<HTMLElement>("usage-line");
  try {
    const view = await fetchUsage();
    const media = mediaLine(view.project);
    const mediaBox = el<HTMLElement>("media-line");
    mediaBox.textContent = media ?? "";
    mediaBox.classList.toggle("hidden", media === null);
    const mine = view.tenants.find((u) => u.tenant_id === tenantId);
    if (!mine) {
      // Sin filas todavía: el negocio no tiene productos ni fotos.
      photosUsed = 0;
      line.textContent = usageLine({
        tenant_id: tenantId,
        products: 0,
        photos: 0,
        photo_mb: 0,
        data_mb: 0,
      });
    } else {
      photosUsed = mine.photos;
      line.textContent = usageLine(mine);
    }
  } catch {
    photosUsed = null;
    line.textContent =
      "No se pudo leer el peso ahora. Intenta de nuevo en un rato.";
  }
  paintQuota();
}

function say(node: HTMLElement, text: string, ok: boolean, base: string): void {
  node.textContent = text;
  node.className =
    base + (ok ? " text-[var(--color-ok)]" : " text-[var(--color-danger)]");
}

function tenantIdFromUrl(): string | null {
  const id = new URLSearchParams(window.location.search).get("id");
  return id && id.length > 10 ? id : null;
}

async function loadPayments(tenantId: string): Promise<void> {
  const box = el<HTMLElement>("payments-list");
  box.textContent = "Cargando cobros…";
  try {
    const payments: AgencyPayment[] = await fetchPayments(tenantId);
    if (payments.length === 0) {
      box.innerHTML =
        '<p class="text-sm text-[var(--color-ink-soft)]">Todavía no hay cobros.</p>';
      return;
    }
    box.innerHTML = `<ul class="space-y-2 text-sm">${payments
      .map(
        (
          p,
        ) => `<li class="rounded-md border border-[var(--color-line)] px-3 py-2">
          <span class="font-semibold">${escapeHtml(fmtDate(p.paid_at))}</span>
          · ${escapeHtml(p.plan_name ?? `${p.days_added} días`)}
          · hasta ${escapeHtml(fmtDate(p.paid_until_after))}
          ${p.reference ? ` · ${escapeHtml(p.reference)}` : ""}
        </li>`,
      )
      .join("")}</ul>`;
  } catch (e) {
    box.textContent = errorAmigable(e);
  }
}

/** La tarjeta «Zona de peligro»; se crea al abrir la ficha y se repinta con cada cambio del negocio. */
let dangerZone: DangerZone | null = null;

function fillDetail(t: AgencyTenant): void {
  el<HTMLElement>("detail-title").textContent = t.name;
  el<HTMLElement>("detail-meta").textContent =
    `Código: ${t.slug} · País: ${t.country_code} · ${estadoLabel(t.effective_status)}` +
    (t.in_grace ? " (gracia)" : "") +
    ` · ${canalLabel(t.order_channel)} · ${entregaLabel(t.fulfillment_methods)} · Pago hasta: ${fmtDate(t.paid_until)}`;

  el<HTMLInputElement>("edit-name").value = t.name;
  el<HTMLSelectElement>("edit-status").value = t.status;
  el<HTMLSelectElement>("edit-channel").value = t.order_channel;
  el<HTMLSelectElement>("edit-fulfillment").value = t.fulfillment_methods;
  el<HTMLInputElement>("edit-site").value = t.site_url ?? "";

  const siteLink = el<HTMLAnchorElement>("link-site");
  const siteEmpty = el<HTMLElement>("link-site-empty");
  if (t.site_url) {
    const href = safeHttpUrl(t.site_url) ?? "#";
    siteLink.href = href;
    siteLink.textContent = "Abrir web del cliente";
    siteLink.classList.remove("hidden");
    siteEmpty.classList.add("hidden");
  } else {
    siteLink.classList.add("hidden");
    siteEmpty.classList.remove("hidden");
  }
  fillDomain(t);
  dangerZone?.update(t);
  photoQuota = t.photo_quota ?? DEFAULT_PHOTO_QUOTA;
  el<HTMLInputElement>("quota-input").value = String(photoQuota);
  paintQuota();
  el<HTMLElement>("cobros-summary").textContent =
    `${estadoLabel(t.effective_status)} · pago válido hasta ${fmtDate(t.paid_until)}`;
  el<HTMLElement>("link-booking").textContent = t.booking_mode
    ? `Modo: ${t.booking_mode} · plantilla ${t.template_id ?? "—"} · tema ${t.theme_id ?? "—"}`
    : `Plantilla ${t.template_id ?? "—"} · tema ${t.theme_id ?? "—"}`;
  el<HTMLSelectElement>("theme-select").value = t.theme_id ?? DEFAULT_THEME_ID;
  fillLook(el<HTMLElement>("theme-look"), "theme", t);
  toggleLook(
    el<HTMLElement>("theme-look"),
    el<HTMLSelectElement>("theme-select").value,
  );
  el<HTMLElement>("theme-look").dispatchEvent(new Event("change"));
}

function fillDomain(t: AgencyTenant): void {
  const current = el<HTMLElement>("domain-current");
  current.textContent = isMimbriUrl(t.site_url)
    ? `Dirección actual: ${t.site_url}`
    : t.site_url
      ? `Dirección actual: ${t.site_url} (provisional). Pon una .mimbri.com.`
      : "Aún no tiene dirección.";
  el<HTMLButtonElement>("btn-domain").textContent = domainButtonLabel(
    t.site_url,
  );
  const input = el<HTMLInputElement>("domain-label");
  if (input.value.trim() === "" || input.dataset.auto === "1") {
    input.value = suggestLabel(t.site_url, t.name);
    input.dataset.auto = "1";
  }
}

function initDomainPanel(id: string): void {
  const input = el<HTMLInputElement>("domain-label");
  input.addEventListener("input", () => {
    input.dataset.auto = "0";
  });
  el<HTMLFormElement>("domain-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = el<HTMLElement>("domain-msg");
    const btn = el<HTMLButtonElement>("btn-domain");
    const label = input.value.trim().toLowerCase();
    const shown = `https://${label}.mimbri.com`;
    if (!window.confirm(`¿Poner la dirección ${shown} y publicar la tienda?`))
      return;
    btn.disabled = true;
    msg.textContent = "Guardando…";
    msg.className = "mt-3 text-sm font-semibold text-[var(--color-ink-soft)]";
    try {
      const r = await setStoreDomain(id, label);
      msg.textContent = domainDoneText(r.site_url, r.publish_error);
      msg.className = r.publish_error
        ? "mt-3 text-sm font-semibold text-[var(--color-danger)]"
        : "mt-3 text-sm font-semibold text-[var(--color-ok)]";
      const tenants = await fetchTenants();
      const t = tenants.find((x) => x.id === id);
      if (t) fillDetail(t);
      if (r.publish) {
        renderPublish(r.publish);
        schedulePublishPoll(id, r.publish);
      }
      void alta?.refresh();
    } catch (e) {
      msg.textContent = domainErrorFromError(e) ?? errorAmigable(e);
      msg.className = "mt-3 text-sm font-semibold text-[var(--color-danger)]";
    } finally {
      btn.disabled = false;
    }
  });
}

/** The alta section (the 4 steps); Publicar is turned off while any light is «Falta». */
let alta: { refresh(): Promise<void> } | null = null;
let canPublish = true;
let blockText: string | null = null;

function applyPublishButton(): void {
  el<HTMLButtonElement>("btn-publish").disabled =
    !canPublish || blockText !== null;
  el<HTMLElement>("publish-block").textContent = blockText ?? "";
}

function onAltaView(view: AltaView): void {
  blockText = publishBlock(view);
  applyPublishButton();
}

const PUBLISH_POLL_MS = 10_000;
let publishTimer: number | undefined;

function renderPublish(view: PublishView): void {
  const d = describePublish(view);
  const headline = el<HTMLElement>("publish-headline");
  headline.textContent = d.headline;
  headline.className =
    "mt-2 text-base font-semibold " +
    (d.tone === "ok"
      ? "text-[var(--color-ok)]"
      : d.tone === "error"
        ? "text-[var(--color-danger)]"
        : "");

  const detail = el<HTMLElement>("publish-detail");
  detail.textContent = d.detail ?? "";
  detail.classList.toggle("hidden", d.detail === null);

  el<HTMLElement>("publish-times").textContent = view.published_at
    ? `Publicada: ${relativeTime(view.published_at, new Date())}`
    : "Sin publicar desde el CRM";

  const link = el<HTMLAnchorElement>("publish-run-link");
  const runUrl = view.run?.run_url ? safeHttpUrl(view.run.run_url) : null;
  if (runUrl) {
    link.href = runUrl;
    link.classList.remove("hidden");
  } else {
    link.classList.add("hidden");
  }

  const btn = el<HTMLButtonElement>("btn-publish");
  btn.textContent = d.publishLabel;
  canPublish = d.canPublish;
  applyPublishButton();
}

function schedulePublishPoll(id: string, view: PublishView): void {
  window.clearTimeout(publishTimer);
  if (view.status !== "publishing") return;
  publishTimer = window.setTimeout(async () => {
    try {
      const next = await fetchPublish(id);
      renderPublish(next);
      schedulePublishPoll(id, next);
      // The publication ended: the live web can now be checked.
      if (next.status !== "publishing") void alta?.refresh();
    } catch {
      schedulePublishPoll(id, view);
    }
  }, PUBLISH_POLL_MS);
}

function initPublishPanel(id: string): void {
  const msg = el<HTMLElement>("publish-msg");
  const say = (text: string, ok: boolean) => {
    msg.textContent = text;
    msg.className = ok
      ? "mt-3 text-sm font-semibold text-[var(--color-ok)]"
      : "mt-3 text-sm font-semibold text-[var(--color-danger)]";
  };
  const show = (view: PublishView) => {
    renderPublish(view);
    schedulePublishPoll(id, view);
  };

  el<HTMLButtonElement>("btn-publish").addEventListener("click", async () => {
    if (!window.confirm("¿Publicar la tienda ahora?")) return;
    try {
      show(await startPublish(id));
      say("Publicación iniciada. Tarda unos 2–3 minutos.", true);
    } catch (e) {
      say(publishErrorMessage(e) ?? errorAmigable(e), false);
    }
  });

  fetchPublish(id)
    .then(show)
    .catch((e) => say(publishErrorMessage(e) ?? errorAmigable(e), false));
}

export async function initDetailPage(): Promise<void> {
  const id = tenantIdFromUrl();
  const err = el<HTMLElement>("detail-error");
  const panel = el<HTMLElement>("detail-panel");

  if (!id) {
    err.textContent = "Falta el negocio. Vuelve a Negocios y elige uno.";
    err.classList.remove("hidden");
    panel.classList.add("hidden");
    return;
  }

  dangerZone = initTenantDelete(id);

  const lookBox = el<HTMLElement>("theme-look");
  lookBox.innerHTML = lookWithPhoneHtml("theme");
  initPhonePreview(
    lookBox,
    "theme",
    () => el<HTMLSelectElement>("theme-select").value,
  );
  el<HTMLSelectElement>("theme-select").addEventListener("change", () => {
    toggleLook(lookBox, el<HTMLSelectElement>("theme-select").value);
    lookBox.dispatchEvent(new Event("change"));
  });

  // The theme list is a convenience: if it does not load, the rest of the page still works.
  try {
    const { themes } = await fetchVerticals();
    el<HTMLSelectElement>("theme-select").innerHTML = themes
      .map(
        (th) =>
          `<option value="${escapeHtml(th.id)}">${escapeHtml(th.label)}</option>`,
      )
      .join("");
  } catch (e) {
    say(
      el<HTMLElement>("theme-msg"),
      errorAmigable(e),
      false,
      "mt-2 text-sm font-semibold",
    );
  }

  try {
    const tenants = await fetchTenants();
    const t = tenants.find((x) => x.id === id);
    if (!t) {
      err.textContent = "No se encontró ese negocio.";
      err.classList.remove("hidden");
      panel.classList.add("hidden");
      return;
    }
    fillDetail(t);
    panel.classList.remove("hidden");
    // Not awaited: the card is optional and only for restaurants.
    void initRestaurantCard(id, t.template_id);
    alta = createAltaPanel(id, {
      slug: t.slug,
      onView: onAltaView,
      onTenant: fillDetail,
    });
    // Not awaited: the page loads whole even if the review is slow.
    void alta.refresh();

    const plans = await fetchPlans();
    el<HTMLSelectElement>("pay-plan").innerHTML = plans
      .map(
        (p) =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`,
      )
      .join("");

    await loadPayments(id);
  } catch (e) {
    err.textContent = errorAmigable(e);
    err.classList.remove("hidden");
    panel.classList.add("hidden");
    return;
  }

  const inventoryHref = `/inventario/?id=${encodeURIComponent(id)}`;
  el<HTMLAnchorElement>("link-inventory").href = inventoryHref;
  el<HTMLAnchorElement>("alta-inventory-link").href = inventoryHref;
  el<HTMLAnchorElement>("link-bulk").href =
    `/carga/?id=${encodeURIComponent(id)}`;
  el<HTMLAnchorElement>("link-table").href =
    `/inventario-tabla/?id=${encodeURIComponent(id)}`;
  // No se espera: la ficha carga entera aunque el peso tarde.
  void loadUsage(id);
  el<HTMLFormElement>("quota-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = el<HTMLElement>("quota-msg");
    const base = "mt-2 min-h-6 text-sm font-semibold";
    const parsed = parseQuota(
      el<HTMLInputElement>("quota-input").value,
      photosUsed ?? 0,
    );
    if (!parsed.ok) {
      say(msg, parsed.message, false, base);
      return;
    }
    try {
      const t = await patchTenant(id, { photo_quota: parsed.value });
      fillDetail(t);
      say(msg, "Tope guardado.", true, base);
    } catch (e) {
      say(msg, errorAmigable(e), false, base);
    }
  });
  initPublishPanel(id);
  initDomainPanel(id);
  // Not awaited: the page does not wait for the owner's email.
  void initOwnerAccessPanel(id);

  el<HTMLButtonElement>("btn-theme-save").addEventListener(
    "click",
    async () => {
      const msg = el<HTMLElement>("theme-msg");
      const base = "mt-2 text-sm font-semibold";
      try {
        const themeId = el<HTMLSelectElement>("theme-select").value;
        const t = await patchTenant(id, {
          theme_id: themeId,
          ...lookPatch(themeId, readLook(lookBox, "theme")),
        });
        fillDetail(t);
        say(
          msg,
          "Guardado. Pulsa Publicar para verlo en la tienda.",
          true,
          base,
        );
      } catch (e) {
        say(msg, errorAmigable(e), false, base);
      }
    },
  );

  el<HTMLButtonElement>("btn-pause").addEventListener("click", async () => {
    const msg = el<HTMLElement>("quick-msg");
    msg.textContent = "Pausando…";
    try {
      const t = await patchTenant(id, { status: "paused" });
      fillDetail(t);
      msg.textContent = "Servicio pausado";
      msg.className = "text-sm font-semibold text-[var(--color-ok)]";
      void alta?.refresh();
    } catch (e) {
      msg.textContent = errorAmigable(e);
      msg.className = "text-sm font-semibold text-[var(--color-danger)]";
    }
  });

  el<HTMLButtonElement>("btn-activate").addEventListener("click", async () => {
    const msg = el<HTMLElement>("quick-msg");
    msg.textContent = "Reactivando…";
    try {
      const t = await patchTenant(id, { status: "active" });
      fillDetail(t);
      msg.textContent = "Servicio reactivado";
      msg.className = "text-sm font-semibold text-[var(--color-ok)]";
      void alta?.refresh();
    } catch (e) {
      msg.textContent = errorAmigable(e);
      msg.className = "text-sm font-semibold text-[var(--color-danger)]";
    }
  });

  el<HTMLFormElement>("edit-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = el<HTMLElement>("edit-msg");
    msg.textContent = "Guardando…";
    try {
      const site = el<HTMLInputElement>("edit-site").value.trim() || null;
      const newName = el<HTMLInputElement>("edit-name").value;
      const nameChanged =
        newName.trim() !== el<HTMLElement>("detail-title").textContent?.trim();
      const t = await patchTenant(id, {
        name: newName,
        status: el<HTMLSelectElement>("edit-status").value,
        order_channel: el<HTMLSelectElement>("edit-channel").value,
        fulfillment_methods: el<HTMLSelectElement>("edit-fulfillment").value,
        site_url: site,
      });
      fillDetail(t);
      void alta?.refresh();
      msg.textContent = nameSavedText(nameChanged);
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-ok)]";
    } catch (e) {
      msg.textContent = errorAmigable(e);
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-danger)]";
    }
  });

  // Una clave por cobro: un doble clic o un reintento envían la misma y no se duplica.
  const payKey = createPaymentKey();
  el<HTMLFormElement>("pay-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = el<HTMLElement>("pay-msg");
    msg.textContent = "Guardando cobro…";
    try {
      const paidAtRaw = el<HTMLInputElement>("pay-at").value;
      const result = await registerPayment(id, {
        plan_id: el<HTMLSelectElement>("pay-plan").value,
        reference: el<HTMLInputElement>("pay-ref").value.trim() || null,
        idempotency_key: payKey.get(),
        ...(paidAtRaw ? { paid_at: new Date(paidAtRaw).toISOString() } : {}),
      });
      payKey.renew();
      if (result.tenant) fillDetail(result.tenant);
      await loadPayments(id);
      void alta?.refresh();
      msg.textContent = "Cobro guardado";
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-ok)]";
    } catch (e) {
      msg.textContent = errorAmigable(e);
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-danger)]";
    }
  });
}

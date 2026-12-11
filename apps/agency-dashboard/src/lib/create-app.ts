import {
  createTenant,
  fetchCountries,
  fetchVerticals,
  type VerticalMeta,
} from "./api";
import {
  isSellPathVertical,
  orderSellPathVerticals,
} from "./sell-path-templates";
import { lookPatch, readLook, toggleLook } from "./look-picker";
import { initPhonePreview, lookWithPhoneHtml } from "./phone-preview";
import { el, errorAmigable, escapeHtml } from "./ui";

const BOOKING_HINT: Record<string, string> = {
  order: "Modo pedidos (PED-): catálogo + Telegram.",
  appointment: "Modo citas (CIT-): agenda; sin historial clínico.",
  hybrid: "Híbrido: pedidos y huecos de mesa/cita.",
  async_request:
    "Solicitud async: el cliente pide; el dueño confirma por Telegram.",
};

const BTN_ON = "btn btn-primary";
const BTN_OFF = "btn";

export async function initCreatePage(): Promise<void> {
  const sel = el<HTMLSelectElement>("create-country");
  const templateSel = el<HTMLSelectElement>("create-template");
  const themeSel = el<HTMLSelectElement>("create-theme");
  const nicheBox = el<HTMLElement>("create-niche");
  const sellPathBox = el<HTMLElement>("create-sell-path");
  const hint = el<HTMLElement>("create-booking-hint");

  const lookBox = el<HTMLElement>("create-look");
  lookBox.innerHTML = lookWithPhoneHtml("create");
  initPhonePreview(lookBox, "create", () => themeSel.value);
  const syncLook = () => {
    toggleLook(lookBox, themeSel.value);
    lookBox.dispatchEvent(new Event("change"));
  };
  themeSel.addEventListener("change", syncLook);

  let verticals: VerticalMeta[] = [];
  let selectedNiche = "food";

  function renderThemes(
    suggested: string[],
    allThemes: { id: string; label: string }[],
  ) {
    const ordered = [
      ...suggested,
      ...allThemes.map((t) => t.id).filter((id) => !suggested.includes(id)),
    ];
    const uniq = [...new Set(ordered)];
    themeSel.innerHTML = uniq
      .map((id) => {
        const label = allThemes.find((t) => t.id === id)?.label ?? id;
        return `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`;
      })
      .join("");
    syncLook();
  }

  function renderTemplates() {
    const filtered = verticals.filter((v) => v.nicheId === selectedNiche);
    templateSel.innerHTML = filtered
      .map(
        (v) =>
          `<option value="${escapeHtml(v.id)}">${escapeHtml(v.label)} (${escapeHtml(v.bookingMode)})</option>`,
      )
      .join("");
    const first = filtered[0];
    if (first) {
      hint.textContent = BOOKING_HINT[first.bookingMode] ?? "";
    }
  }

  function paintNicheButtons() {
    nicheBox.querySelectorAll("button[data-niche]").forEach((b) => {
      const on = b.getAttribute("data-niche") === selectedNiche;
      b.className = `${on ? BTN_ON : BTN_OFF} niche-btn`;
    });
  }

  function paintSellPathButtons() {
    const current = templateSel.value;
    sellPathBox.querySelectorAll("button[data-vertical]").forEach((b) => {
      const on =
        isSellPathVertical(current) &&
        b.getAttribute("data-vertical") === current;
      b.className = `${on ? BTN_ON : BTN_OFF} sell-path-btn`;
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  try {
    const [countries, catalog] = await Promise.all([
      fetchCountries(),
      fetchVerticals(),
    ]);
    verticals = catalog.verticals;
    sel.innerHTML = countries
      .map(
        (c) =>
          `<option value="${escapeHtml(c.code)}">${escapeHtml(c.code)} — ${escapeHtml(c.currency)}</option>`,
      )
      .join("");

    const recommended = orderSellPathVerticals(verticals);
    sellPathBox.innerHTML = recommended
      .map(
        (v) =>
          `<button type="button" data-vertical="${escapeHtml(v.id)}" aria-pressed="false" class="sell-path-btn ${BTN_OFF}">${escapeHtml(v.label)}</button>`,
      )
      .join("");

    nicheBox.innerHTML = catalog.niches
      .map(
        (n) =>
          `<button type="button" data-niche="${escapeHtml(n.id)}" class="niche-btn ${BTN_OFF}">${escapeHtml(n.label)}</button>`,
      )
      .join("");

    function applyVertical(
      v: VerticalMeta,
      allThemes: { id: string; label: string }[],
    ) {
      selectedNiche = v.nicheId;
      renderTemplates();
      templateSel.value = v.id;
      hint.textContent = BOOKING_HINT[v.bookingMode] ?? "";
      renderThemes(v.suggestedThemes, allThemes);
      paintNicheButtons();
      paintSellPathButtons();
    }

    const firstSell = recommended[0];
    const firstNiche = catalog.niches[0]?.id ?? "food";
    selectedNiche = firstSell?.nicheId ?? firstNiche;
    renderTemplates();
    const initial =
      firstSell ?? verticals.find((v) => v.nicheId === selectedNiche);
    if (initial) {
      applyVertical(initial, [...catalog.themes]);
    } else {
      renderThemes(["apple-light"], [...catalog.themes]);
      paintNicheButtons();
    }

    sellPathBox.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest("button[data-vertical]");
      if (!btn) return;
      const v = verticals.find(
        (x) => x.id === btn.getAttribute("data-vertical"),
      );
      if (v) applyVertical(v, [...catalog.themes]);
    });

    nicheBox.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest("button[data-niche]");
      if (!btn) return;
      selectedNiche = btn.getAttribute("data-niche") ?? selectedNiche;
      paintNicheButtons();
      renderTemplates();
      const v = verticals.find((x) => x.id === templateSel.value);
      renderThemes(v?.suggestedThemes ?? ["apple-light"], [...catalog.themes]);
      paintSellPathButtons();
    });

    templateSel.addEventListener("change", () => {
      const v = verticals.find((x) => x.id === templateSel.value);
      if (v) {
        hint.textContent = BOOKING_HINT[v.bookingMode] ?? "";
        renderThemes(v.suggestedThemes, [...catalog.themes]);
      }
      paintSellPathButtons();
    });
  } catch (e) {
    el<HTMLElement>("create-msg").textContent = errorAmigable(e);
    el<HTMLElement>("create-msg").className =
      "mt-2 text-sm font-semibold text-[var(--color-danger)]";
  }

  el<HTMLFormElement>("create-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const msg = el<HTMLElement>("create-msg");
    msg.textContent = "Creando…";
    try {
      const v = verticals.find((x) => x.id === templateSel.value);
      const tenant = await createTenant({
        slug: el<HTMLInputElement>("create-slug").value,
        name: el<HTMLInputElement>("create-name").value,
        country_code: el<HTMLSelectElement>("create-country").value,
        order_channel: el<HTMLSelectElement>("create-channel").value,
        fulfillment_methods: el<HTMLSelectElement>("create-fulfillment").value,
        trial_days: Number(el<HTMLInputElement>("create-trial").value) || 14,
        template_id: templateSel.value,
        theme_id: themeSel.value,
        ...lookPatch(themeSel.value, readLook(lookBox, "create")),
        ...(v ? { booking_mode: v.bookingMode } : {}),
      });
      msg.textContent = "Creado. Abriendo checklist…";
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-ok)]";
      window.location.href = `/negocio/?id=${encodeURIComponent(tenant.id)}`;
    } catch (e) {
      msg.textContent = errorAmigable(e);
      msg.className = "mt-2 text-sm font-semibold text-[var(--color-danger)]";
    }
  });
}

import {
  fetchPublishSummary,
  fetchTenants,
  fetchUsage,
  type AgencyTenant,
  type PublishSummaryItem,
} from "./api";
import { isInternalTenant } from "./internal-tenants";
import { badgeText } from "./publish-view";
import { estadoClass, estadoLabel } from "./labels";
import {
  mediaLine,
  projectBar,
  usageLine,
  type TenantUsage,
} from "./usage-view";
import { el, errorAmigable, escapeHtml, fmtDate } from "./ui";

function comoEsta(t: AgencyTenant): string {
  const base = estadoLabel(t.effective_status);
  return t.in_grace ? `${base} · gracia` : base;
}

let tenants: AgencyTenant[] = [];
let summaries = new Map<string, PublishSummaryItem>();
/** Peso de cada negocio; vacío si `/usage` no respondió (la lista se ve igual, sin esa línea). */
let usage = new Map<string, TenantUsage>();

/** «https://boutique-aurora.mimbri.com/» → «boutique-aurora.mimbri.com». */
function addressText(siteUrl: string | null): string {
  if (!siteUrl) return "Sin dirección";
  return siteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

function filtered(): AgencyTenant[] {
  const q = el<HTMLInputElement>("filter-q").value.trim().toLowerCase();
  const eff = el<HTMLSelectElement>("filter-effective").value;
  const showInternal = el<HTMLInputElement>("filter-internal").checked;
  return tenants.filter((t) => {
    if (!showInternal && isInternalTenant(t.slug)) return false;
    if (eff && t.effective_status !== eff) return false;
    if (!q) return true;
    return (
      t.slug.toLowerCase().includes(q) ||
      t.name.toLowerCase().includes(q) ||
      t.country_code.toLowerCase().includes(q)
    );
  });
}

function render(): void {
  const body = el<HTMLTableSectionElement>("tenants-body");
  const rows = filtered();
  if (rows.length === 0) {
    body.innerHTML =
      '<tr><td colspan="6" class="px-4 py-8 text-[var(--color-ink-soft)]">No hay negocios con ese filtro</td></tr>';
    return;
  }
  body.innerHTML = rows
    .map((t) => {
      const href = `/negocio/?id=${encodeURIComponent(t.id)}`;
      const sum = summaries.get(t.id);
      const badge = sum ? badgeText(sum.pending, sum.run_status) : null;
      const badgeHtml = badge
        ? `<span class="ml-2 text-xs font-semibold text-[var(--color-warn)]">${escapeHtml(badge)}</span>`
        : "";
      const u = usage.get(t.id);
      const weight = u ? escapeHtml(usageLine(u)) : "";
      return `<tr data-href="${escapeHtml(href)}" class="cursor-pointer border-t border-[var(--color-line)] hover:bg-[var(--color-accent-soft)]">
        <td class="px-4 py-3">
          <span class="font-semibold">${escapeHtml(t.name)}</span>${badgeHtml}
          <div class="text-xs text-[var(--color-ink-soft)]">${escapeHtml(t.slug)} · ${escapeHtml(t.country_code)}</div>
        </td>
        <td class="px-4 py-3 font-semibold ${estadoClass(t.effective_status)}">
          <span class="mr-2 inline-block size-2 rounded-full bg-current" aria-hidden="true"></span>${escapeHtml(comoEsta(t))}
        </td>
        <td class="whitespace-nowrap px-4 py-3">${escapeHtml(fmtDate(t.paid_until))}</td>
        <td class="px-4 py-3">${escapeHtml(addressText(t.site_url))}</td>
        <td class="whitespace-nowrap px-4 py-3 text-[var(--color-ink-soft)]">${weight}</td>
        <td class="px-4 py-3 text-right">
          <a href="${escapeHtml(href)}" class="inline-flex min-h-11 items-center rounded-md border border-[var(--color-field-line)] px-4 text-sm font-semibold hover:border-[var(--color-ink)]">Abrir</a>
        </td>
      </tr>`;
    })
    .join("");

  body.querySelectorAll("tr[data-href]").forEach((tr) => {
    tr.addEventListener("click", () => {
      const href = tr.getAttribute("data-href");
      if (href) window.location.href = href;
    });
  });
}

function paintProjectBar(view: Awaited<ReturnType<typeof fetchUsage>>): void {
  const bar = projectBar(view.project);
  const box = el<HTMLElement>("project-bar");
  const media = mediaLine(view.project);
  box.textContent = media ? `${bar.text} · ${media}` : bar.text;
  box.className =
    "mt-5 px-3 py-2 text-sm " +
    (bar.warn
      ? "border-l-2 border-[var(--color-mark-strong)] bg-[var(--color-mark-soft)] font-semibold"
      : "text-[var(--color-ink-soft)]");
}

async function load(): Promise<void> {
  const err = el<HTMLElement>("tenants-error");
  err.classList.add("hidden");
  try {
    tenants = await fetchTenants();
    render();
    try {
      const items = await fetchPublishSummary();
      summaries = new Map(items.map((i) => [i.tenant_id, i] as const));
      render();
    } catch {
      // the badge is optional; the list must work without it
    }
    try {
      const view = await fetchUsage();
      usage = new Map(view.tenants.map((u) => [u.tenant_id, u] as const));
      paintProjectBar(view);
      render();
    } catch {
      // el peso es opcional: sin él la lista se ve igual
    }
  } catch (e) {
    err.textContent = errorAmigable(e);
    err.classList.remove("hidden");
  }
}

export function initListPage(): void {
  el<HTMLButtonElement>("reload-btn").addEventListener("click", () => {
    void load();
  });
  el<HTMLInputElement>("filter-q").addEventListener("input", () => render());
  el<HTMLSelectElement>("filter-effective").addEventListener("change", () =>
    render(),
  );
  el<HTMLInputElement>("filter-internal").addEventListener("change", () =>
    render(),
  );
  void load();
}

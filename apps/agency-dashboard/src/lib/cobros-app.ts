import { fetchTenants } from "./api";
import { estadoLabel } from "./labels";
import { el, errorAmigable, escapeHtml, fmtDate } from "./ui";

export async function initCobrosPage(): Promise<void> {
  const box = el<HTMLElement>("cobros-list");
  try {
    const tenants = await fetchTenants();
    if (tenants.length === 0) {
      box.innerHTML =
        '<p class="text-sm text-[var(--color-ink-soft)]">No hay negocios.</p>';
      return;
    }
    const now = Date.now();
    box.innerHTML = `<ul class="list-frame">
      ${tenants
        .map((t) => {
          const overdue =
            t.paid_until != null && new Date(t.paid_until).getTime() < now;
          const state = overdue
            ? `<span class="tag tag-attention">Pago vencido</span>`
            : `<span class="tag tag-muted">${escapeHtml(estadoLabel(t.effective_status))}</span>`;
          return `<li class="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div>
              <p class="font-semibold">${escapeHtml(t.name)}</p>
              <p class="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-[var(--color-ink-soft)]">
                ${state}
                <span>pago hasta ${escapeHtml(fmtDate(t.paid_until))}</span>
              </p>
            </div>
            <a
              href="/negocio/?id=${encodeURIComponent(t.id)}#cobros"
              class="btn ${overdue ? "btn-attention" : ""}"
            >Ver o registrar cobro</a>
          </li>`;
        })
        .join("")}
    </ul>`;
  } catch (e) {
    box.innerHTML = `<p class="text-sm font-semibold text-[var(--color-danger)]">${escapeHtml(errorAmigable(e))}</p>`;
  }
}

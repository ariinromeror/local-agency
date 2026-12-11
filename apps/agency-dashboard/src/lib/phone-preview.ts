import {
  previewUrl,
  type PreviewScreen,
} from "@local-saas-engine/core/store-preview";
import { supportsLooks } from "@local-saas-engine/core/store-looks";
import { lookPickerHtml, readLook } from "./look-picker";
import { escapeHtml } from "./ui";

const TABS: { screen: PreviewScreen; label: string }[] = [
  { screen: "inicio", label: "Inicio" },
  { screen: "catalogo", label: "Catálogo" },
  { screen: "pedido", label: "Pedido" },
];

// El celular se ve a 300 px de ancho; la tienda se dibuja a 375 px (su versión de celular) y se achica.
const SCALE = 0.8;
const VIEW_W = 375;
const VIEW_H = 700;

/** Dirección de la vista previa; "" (sin elección) se omite. */
export function previewSrc(
  screen: PreviewScreen,
  look: ReturnType<typeof readLook>,
): string {
  return previewUrl(screen, {
    ...(look.palette_id ? { palette_id: look.palette_id } : {}),
    ...(look.font_pair_id ? { font_pair_id: look.font_pair_id } : {}),
    ...(look.accent_override ? { accent_override: look.accent_override } : {}),
  });
}

/** Marco de celular con pestañas y la tienda dentro. `prefix` separa los ids de la página. */
export function phonePreviewHtml(prefix: string): string {
  const p = escapeHtml(prefix);
  const tabs = TABS.map(
    (t, i) =>
      `<button type="button" data-screen="${t.screen}" aria-pressed="${i === 0}" class="min-h-11 flex-1 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold aria-pressed:border-[var(--color-accent)] aria-pressed:bg-[var(--color-surface)]">${escapeHtml(t.label)}</button>`,
  ).join("");
  const w = Math.round(VIEW_W * SCALE);
  const h = Math.round(VIEW_H * SCALE);
  return `<div id="${p}-phone" class="grid w-[316px] max-w-full gap-2 justify-self-center">
  <div class="flex gap-2" role="group" aria-label="Pantalla de la vista previa">${tabs}</div>
  <div class="rounded-[2rem] bg-[var(--color-ink)] p-2">
    <div class="relative overflow-hidden rounded-[1.5rem] bg-white" style="width:${w}px;height:${h}px;max-width:100%">
      <iframe title="Vista previa de la tienda" loading="lazy" sandbox="allow-scripts allow-same-origin" class="absolute left-0 top-0 border-0" style="width:${VIEW_W}px;height:${VIEW_H}px;transform:scale(${SCALE});transform-origin:top left"></iframe>
    </div>
  </div>
  <p class="text-center text-xs text-[var(--color-ink-soft)]">Productos de ejemplo. Guarda y publica para ver la tienda real.</p>
</div>`;
}

/** «Colores y letras» con el celular a la derecha (debajo en pantallas chicas). */
export function lookWithPhoneHtml(prefix: string): string {
  return `<div class="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">${lookPickerHtml(prefix)}${phonePreviewHtml(prefix)}</div>`;
}

/**
 * Conecta el celular con «Colores y letras»: al cambiar paleta, letras, acento o pestaña,
 * cambia la dirección del iframe al momento. Se oculta si el tema no admite paletas.
 */
export function initPhonePreview(
  root: HTMLElement,
  prefix: string,
  getThemeId: () => string,
): void {
  const iframe = root.querySelector<HTMLIFrameElement>("iframe");
  const wrap = root.querySelector<HTMLElement>(`#${prefix}-phone`);
  const tabs = Array.from(
    root.querySelectorAll<HTMLButtonElement>("button[data-screen]"),
  );
  if (!iframe) return;
  let screen: PreviewScreen = "inicio";

  const update = () => {
    const visible = supportsLooks(getThemeId());
    if (wrap) wrap.hidden = !visible;
    if (!visible) return;
    const next = previewSrc(screen, readLook(root, prefix));
    if (iframe.src !== next) iframe.src = next;
  };

  for (const tab of tabs) {
    tab.addEventListener("click", () => {
      screen = tab.dataset["screen"] as PreviewScreen;
      for (const t of tabs) t.setAttribute("aria-pressed", String(t === tab));
      update();
    });
  }
  root.addEventListener("change", update);
  update();
}

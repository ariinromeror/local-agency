import {
  ACCENTS,
  FONT_PAIRS,
  PALETTES,
  supportsLooks,
} from "@local-saas-engine/core/store-looks";
import { escapeHtml } from "./ui";

export type LookValues = {
  palette_id: string;
  font_pair_id: string;
  accent_override: string;
};

const FIELD =
  "mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] px-3";

function swatch(color: string): string {
  return `<span class="inline-block h-5 w-5 rounded-full border border-[var(--color-line)]" style="background:${escapeHtml(color)}"></span>`;
}

/** Bloque «Colores y letras». `prefix` separa los ids de la página (create / theme). */
export function lookPickerHtml(prefix: string): string {
  const p = escapeHtml(prefix);
  const palettes = PALETTES.map((pal, i) => {
    const c = pal.colors;
    return `<label class="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-[var(--color-line)] px-3 py-2 text-sm has-[:checked]:border-[var(--color-accent)]">
  <input type="radio" name="${p}-palette" value="${escapeHtml(pal.id)}"${i === 0 ? " checked" : ""} />
  <span class="font-semibold">${escapeHtml(pal.label)}</span>
  <span class="ml-auto flex shrink-0 gap-1">${[c.canvas, c.surface, c.accent, c.ink].map(swatch).join("")}</span>
</label>`;
  }).join("\n");
  const fonts = FONT_PAIRS.map(
    (f) =>
      `<option value="${escapeHtml(f.id)}">${escapeHtml(f.label)}</option>`,
  ).join("");
  const accents = [
    `<option value="">Igual que la paleta</option>`,
    ...ACCENTS.map(
      (a) =>
        `<option value="${escapeHtml(a.id)}">${escapeHtml(a.label)}</option>`,
    ),
  ].join("");
  return `<fieldset class="grid gap-2">
  <legend class="text-sm font-semibold">Colores y letras</legend>
  <div class="grid gap-2 sm:grid-cols-2 md:grid-cols-1">${palettes}</div>
  <label class="text-sm">Letras
    <select id="${p}-font" class="${FIELD}">${fonts}</select>
  </label>
  <label class="text-sm">Color de botones y detalles
    <select id="${p}-accent" class="${FIELD}">${accents}</select>
  </label>
</fieldset>`;
}

export function readLook(root: HTMLElement, prefix: string): LookValues {
  const checked = root.querySelector<HTMLInputElement>(
    `input[name="${prefix}-palette"]:checked`,
  );
  return {
    palette_id: checked?.value ?? PALETTES[0]!.id,
    font_pair_id:
      root.querySelector<HTMLSelectElement>(`#${prefix}-font`)?.value ??
      FONT_PAIRS[0]!.id,
    accent_override:
      root.querySelector<HTMLSelectElement>(`#${prefix}-accent`)?.value ?? "",
  };
}

export function fillLook(
  root: HTMLElement,
  prefix: string,
  t: {
    palette_id?: string | null;
    font_pair_id?: string | null;
    accent_override?: string | null;
  },
): void {
  const paletteId = t.palette_id || PALETTES[0]!.id;
  root
    .querySelectorAll<HTMLInputElement>(`input[name="${prefix}-palette"]`)
    .forEach((r) => {
      r.checked = r.value === paletteId;
    });
  const font = root.querySelector<HTMLSelectElement>(`#${prefix}-font`);
  if (font) font.value = t.font_pair_id || FONT_PAIRS[0]!.id;
  const accent = root.querySelector<HTMLSelectElement>(`#${prefix}-accent`);
  if (accent) accent.value = t.accent_override || "";
}

/** Campos a enviar al API; `{}` si el tema no admite paleta. "" = sin elección. */
export function lookPatch(themeId: string, v: LookValues): Partial<LookValues> {
  if (!supportsLooks(themeId)) return {};
  return {
    palette_id: v.palette_id,
    font_pair_id: v.font_pair_id,
    accent_override: v.accent_override,
  };
}

/** Muestra u oculta el bloque según el tema elegido. */
export function toggleLook(box: HTMLElement, themeId: string): void {
  box.hidden = !supportsLooks(themeId);
}

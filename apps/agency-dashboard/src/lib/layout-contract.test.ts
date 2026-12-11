import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string): string =>
  readFileSync(`${ROOT}apps/agency-dashboard/${path}`, "utf8");

describe("base visual del CRM (Resaltador)", () => {
  it("el marco no carga Google Fonts", () => {
    const layout = read("src/layouts/Layout.astro");
    expect(layout).not.toContain("googleapis");
    expect(layout).not.toContain("gstatic");
  });

  it("los estilos definen la paleta y Figtree de archivo propio", () => {
    const css = read("src/styles/global.css");
    expect(css).toContain("--color-paper: #f7f7f5");
    expect(css).toContain("--color-ink: #0f0f10");
    expect(css).toContain("--brand-mark: #ffc933");
    expect(css).toContain("--color-mark: var(--brand-mark)");
    expect(css).toContain("@font-face");
    expect(css).toContain("/fonts/figtree/figtree-latin-wght.woff2");
  });

  it("el archivo de la tipografía está en public", () => {
    expect(() =>
      readFileSync(
        `${ROOT}apps/agency-dashboard/public/fonts/figtree/figtree-latin-wght.woff2`,
      ),
    ).not.toThrow();
  });

  it("las cabeceras no abren Google Fonts", () => {
    const headers = read("public/_headers");
    expect(headers).not.toContain("googleapis");
    expect(headers).not.toContain("gstatic");
  });

  it("el menú conserva las rutas", () => {
    const layout = read("src/layouts/Layout.astro");
    for (const href of ["/", "/control", "/nuevo", "/cobros"]) {
      expect(layout).toContain(`href="${href}"`);
    }
  });

  it("el menú lateral es fijo desde 1024 px", () => {
    expect(read("src/layouts/Layout.astro")).toContain("lg:fixed");
  });
});

describe("ficha del negocio", () => {
  const page = () => read("src/pages/negocio.astro");

  // Los `id` que usan detail-app, alta-panel, telegram-panel y los demás paneles: rediseñar la ficha no puede quitar ninguno.
  const REQUIRED_IDS = [
    "alta",
    "alta-body",
    "alta-checked",
    "alta-done",
    "alta-head",
    "alta-inventory-link",
    "alta-items-catalog",
    "alta-items-publish",
    "alta-items-telegram",
    "alta-items-web",
    "alta-msg",
    "alta-step-catalog",
    "alta-step-now",
    "alta-step-publish",
    "alta-step-status-catalog",
    "alta-step-status-publish",
    "alta-step-status-telegram",
    "alta-step-status-web",
    "alta-step-telegram",
    "alta-step-web",
    "btn-activate",
    "btn-alta-check",
    "btn-alta-detail",
    "btn-domain",
    "btn-owner-change",
    "btn-owner-change-cancel",
    "btn-owner-change-save",
    "btn-owner-copy",
    "btn-owner-grant",
    "btn-pause",
    "btn-prov-telegram",
    "btn-publish",
    "btn-site-host-copy",
    "btn-site-use",
    "btn-tg-change",
    "btn-tg-copy-link",
    "btn-tg-copy-message",
    "btn-theme-save",
    "btn-turnstile-done",
    "btn-turnstile-undo",
    "cobros",
    "detail-error",
    "detail-meta",
    "detail-panel",
    "detail-title",
    "domain",
    "domain-current",
    "domain-form",
    "domain-label",
    "domain-msg",
    "edit-channel",
    "edit-form",
    "edit-fulfillment",
    "edit-msg",
    "edit-name",
    "edit-site",
    "edit-status",
    "inventory-link",
    "link-booking",
    "link-bulk",
    "link-inventory",
    "link-site",
    "link-site-empty",
    "owner-access",
    "owner-change-form",
    "owner-email",
    "owner-form",
    "owner-have",
    "owner-loading",
    "owner-msg",
    "owner-new-email",
    "owner-sentence",
    "pay-at",
    "pay-form",
    "payments-list",
    "pay-msg",
    "pay-plan",
    "pay-ref",
    "publish",
    "publish-block",
    "publish-detail",
    "publish-headline",
    "publish-msg",
    "publish-run-link",
    "publish-times",
    "quick-msg",
    "site-have",
    "site-host",
    "site-msg",
    "site-open",
    "site-proposal",
    "site-propose",
    "site-url",
    "telegram",
    "tg-connected",
    "tg-kind-group",
    "tg-kind-personal",
    "tg-links",
    "tg-message",
    "tg-msg",
    "tg-owner",
    "tg-start",
    "tg-waiting",
    "theme-msg",
    "theme-select",
  ];

  // Lo nuevo de la tarjeta «Peso».
  const NEW_IDS = [
    "detail-usage",
    "photo-quota-text",
    "quota-form",
    "quota-input",
    "btn-quota-save",
    "quota-msg",
    "link-cobros",
    "cobros-summary",
    "link-table",
  ];

  // La zona de peligro: borrar el negocio (paso 31).
  const DANGER_IDS = [
    "danger-zone",
    "btn-delete-tenant",
    "delete-tenant-dialog",
    "delete-tenant-summary",
    "delete-tenant-confirm",
    "btn-delete-tenant-confirm",
    "delete-tenant-msg",
  ];

  it.each(REQUIRED_IDS)("conserva #%s", (id) => {
    expect(page()).toContain(`id="${id}"`);
  });

  it.each(NEW_IDS)("tiene #%s", (id) => {
    expect(page()).toContain(`id="${id}"`);
  });

  it.each(DANGER_IDS)("la zona de peligro tiene #%s", (id) => {
    expect(page()).toContain(`id="${id}"`);
  });

  it("no repite ningún id", () => {
    const found = [...page().matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(found.filter((id, i) => found.indexOf(id) !== i)).toEqual([]);
  });
});

describe("cobros, alta y centro de control", () => {
  // Los `id` que usan cobros-app, create-app y el script de control: rediseñar no puede quitar ninguno.
  const IDS: Record<string, string[]> = {
    "src/pages/cobros.astro": ["cobros-list"],
    "src/pages/nuevo.astro": [
      "create-form",
      "create-sell-path",
      "create-niche",
      "create-template",
      "create-booking-hint",
      "create-theme",
      "create-slug",
      "create-name",
      "create-country",
      "create-trial",
      "create-channel",
      "create-fulfillment",
      "create-msg",
    ],
    "src/pages/control.astro": [
      "ctrl-api",
      "ctrl-tenants",
      "ctrl-active",
      "ctrl-queue",
      "btn-broadcast",
      "broadcast-msg",
      "queue-tbody",
      "ctrl-reload",
      "ctrl-tbody",
      "ctrl-error",
    ],
  };

  const cases = Object.entries(IDS).flatMap(([path, ids]) =>
    ids.map((id) => [path, id] as const),
  );

  it.each(cases)("%s conserva #%s", (path, id) => {
    expect(read(path)).toContain(`id="${id}"`);
  });

  const PAGES = [
    "src/pages/cobros.astro",
    "src/pages/nuevo.astro",
    "src/pages/control.astro",
    "src/pages/manuales/alta-tenant-60-min.astro",
    "src/lib/cobros-app.ts",
  ];

  it.each(PAGES)("%s no usa sombras ni el gris azulado viejo", (path) => {
    const src = read(path);
    expect(src).not.toContain("shadow-");
    expect(src).not.toContain("#eef2f6");
    expect(src).not.toContain("bg-[var(--color-panel)]");
  });

  it("las tablas de control van en un marco, con botones del sistema", () => {
    const src = read("src/pages/control.astro");
    expect(src).toContain("list-frame");
    expect(src).toContain('class="card"');
    expect(src).toContain("btn");
  });

  it("cobros marca en amarillo solo lo vencido", () => {
    const src = read("src/lib/cobros-app.ts");
    expect(src).toContain("tag-attention");
    expect(src).toContain("list-frame");
  });

  it("el alta usa campos y botones del sistema", () => {
    const src = read("src/pages/nuevo.astro");
    expect(src).toContain("field");
    expect(src).toContain("btn-primary");
  });
});

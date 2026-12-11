import { describe, expect, it } from "vitest";
import {
  mbText,
  mediaLine,
  projectBar,
  usageLine,
  type ProjectUsage,
  type TenantUsage,
} from "./usage-view";

const tenant: TenantUsage = {
  tenant_id: "t1",
  products: 120,
  photos: 340,
  photo_mb: 98.4,
  data_mb: 0.1,
};

const project: ProjectUsage = {
  db_mb: 24.5,
  storage_mb: 412,
  db_limit_mb: 500,
  storage_limit_mb: 1024,
  media_mb: 143,
  media_limit_mb: 10240,
  warn: false,
};

describe("mbText", () => {
  it.each([
    [98.4, "98,4"],
    [412, "412"],
    [24.5, "24,5"],
    [0, "0"],
    [0.1, "0,1"],
  ])("%s → %s (coma decimal, sin «,0»)", (n, text) => {
    expect(mbText(n)).toBe(text);
  });
});

describe("usageLine", () => {
  it("productos, fotos y MB de fotos con coma decimal", () => {
    expect(usageLine(tenant)).toBe("120 productos · 340 fotos · 98,4 MB");
  });

  it("con uno solo va en singular", () => {
    expect(
      usageLine({ ...tenant, products: 1, photos: 1, photo_mb: 0.1 }),
    ).toBe("1 producto · 1 foto · 0,1 MB");
  });

  it("negocio vacío", () => {
    expect(usageLine({ ...tenant, products: 0, photos: 0, photo_mb: 0 })).toBe(
      "0 productos · 0 fotos · 0 MB",
    );
  });
});

describe("projectBar", () => {
  it("con límite dice cuánto lleva y el porcentaje", () => {
    expect(projectBar(project)).toEqual({
      text: "Supabase: 412 MB de 1024 MB (40 %)",
      warn: false,
    });
  });

  it("desde el aviso dice el porcentaje y que toca revisar el plan", () => {
    expect(projectBar({ ...project, storage_mb: 840, warn: true })).toEqual({
      text: "Supabase va por el 82 %: toca revisar el plan.",
      warn: true,
    });
  });

  it("sin límite solo dice cuánto usa, sin aviso", () => {
    expect(
      projectBar({
        db_mb: 24.5,
        storage_mb: 412,
        db_limit_mb: null,
        storage_limit_mb: null,
        media_mb: null,
        media_limit_mb: null,
        warn: false,
      }),
    ).toEqual({ text: "Supabase: 412 MB usados", warn: false });
  });

  it("muestra la medida que va más llena (base o archivos)", () => {
    expect(projectBar({ ...project, db_mb: 400, storage_mb: 100 }).text).toBe(
      "Supabase: 400 MB de 500 MB (80 %)",
    );
  });

  it("si el servidor avisa pero no hay límite que mostrar, igual marca el aviso", () => {
    const bar = projectBar({
      db_mb: 1,
      storage_mb: 1,
      db_limit_mb: null,
      storage_limit_mb: null,
      media_mb: null,
      media_limit_mb: null,
      warn: true,
    });
    expect(bar.warn).toBe(true);
    expect(bar.text).toContain("toca revisar el plan");
  });
});

describe("mediaLine", () => {
  it("con límite: MB usados, límite y porcentaje", () => {
    expect(mediaLine(project)).toBe("Fotos en R2: 143 MB de 10240 MB (1 %)");
  });
  it("sin límite: solo lo usado, con coma decimal", () => {
    expect(
      mediaLine({ ...project, media_mb: 98.4, media_limit_mb: null }),
    ).toBe("Fotos en R2: 98,4 MB usados");
  });
  it("sin dato: null", () => {
    expect(mediaLine({ ...project, media_mb: null })).toBeNull();
  });
});

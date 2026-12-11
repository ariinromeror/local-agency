/** Peso de un negocio, como lo devuelve `GET /usage` de agency-api. */
export type TenantUsage = {
  tenant_id: string;
  products: number;
  photos: number;
  photo_mb: number;
  data_mb: number;
};

/** Lo que lleva el proyecto entero y los límites de su plan (null = sin límite configurado). */
export type ProjectUsage = {
  db_mb: number;
  storage_mb: number;
  db_limit_mb: number | null;
  storage_limit_mb: number | null;
  /** Fotos en R2; null si no se pudo leer. */
  media_mb: number | null;
  media_limit_mb: number | null;
  warn: boolean;
};

export type UsageView = { tenants: TenantUsage[]; project: ProjectUsage };

/** 98.4 → «98,4»; 412 → «412» (coma decimal, sin «,0»). */
export function mbText(mb: number): string {
  const rounded = Math.round(mb * 10) / 10;
  return String(rounded).replace(".", ",");
}

/** «120 productos · 340 fotos · 98,4 MB». */
export function usageLine(u: TenantUsage): string {
  const products = `${u.products} ${u.products === 1 ? "producto" : "productos"}`;
  const photos = `${u.photos} ${u.photos === 1 ? "foto" : "fotos"}`;
  return `${products} · ${photos} · ${mbText(u.photo_mb)} MB`;
}

type Measure = { used: number; limit: number };

/** La medida con límite que va más llena (base de datos o archivos), o null si ninguna tiene límite. */
function fullest(p: ProjectUsage): Measure | null {
  const measures: Measure[] = [];
  if (p.db_limit_mb !== null) {
    measures.push({ used: p.db_mb, limit: p.db_limit_mb });
  }
  if (p.storage_limit_mb !== null) {
    measures.push({ used: p.storage_mb, limit: p.storage_limit_mb });
  }
  if (measures.length === 0) return null;
  return measures.reduce((a, b) =>
    b.used / b.limit > a.used / a.limit ? b : a,
  );
}

/** La barra de arriba de la lista: cuánto lleva el proyecto y si toca revisar el plan. */
export function projectBar(p: ProjectUsage): { text: string; warn: boolean } {
  const m = fullest(p);
  if (m === null) {
    return p.warn
      ? {
          text: "Supabase está cerca del límite: toca revisar el plan.",
          warn: true,
        }
      : { text: `Supabase: ${mbText(p.storage_mb)} MB usados`, warn: false };
  }
  const percent = Math.round((m.used / m.limit) * 100);
  if (p.warn) {
    return {
      text: `Supabase va por el ${percent} %: toca revisar el plan.`,
      warn: true,
    };
  }
  return {
    text: `Supabase: ${mbText(m.used)} MB de ${mbText(m.limit)} MB (${percent} %)`,
    warn: false,
  };
}

/** «Fotos en R2: 143 MB de 10240 MB (1 %)»; sin límite «… MB usados»; sin dato, null. */
export function mediaLine(p: ProjectUsage): string | null {
  if (p.media_mb === null) return null;
  if (p.media_limit_mb === null) {
    return `Fotos en R2: ${mbText(p.media_mb)} MB usados`;
  }
  const percent = Math.round((p.media_mb / p.media_limit_mb) * 100);
  return `Fotos en R2: ${mbText(p.media_mb)} MB de ${mbText(p.media_limit_mb)} MB (${percent} %)`;
}

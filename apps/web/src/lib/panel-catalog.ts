/**
 * Catálogo de un negocio que se edita desde el panel del dueño (catalog_source = 'panel'),
 * para el build de la tienda. Lee la función pública `panel_store_catalog` con la clave
 * pública (anon) de Supabase: no entra ningún secreto al build. Funciones puras y
 * fetch inyectable; `scripts/fetch-catalog.mjs` es solo el envoltorio.
 */

import { variantKeys } from "@local-saas-engine/core/product-input";

/** La clave de las opciones donde el panel guarda los colores. */
const COLORS_KEY = "Colores";

export type PanelRow = {
  sku: string;
  name: string;
  description: string | null;
  price_minor: number;
  currency: string;
  category: string | null;
  options: Record<string, string[]> | null;
  image_url: string | null;
  /** Fotos en orden; la primera es la portada. Falta en una base sin la migración B2. */
  image_urls?: string[] | null;
  stock: number | null;
  /** Precio de oferta (céntimos); null o ausente = sin oferta. Falta en una base sin la migración de oferta. */
  sale_price_minor?: number | null;
  /** Tallas en 0 (B8); null sin control por talla. Falta en una base sin la migración M6. */
  sold_out_options?: string[] | null;
  /** Foto → color («https://…/b.jpg»: «Rojo»); una foto que no aparece sirve para todos. Falta sin la migración de colores. */
  image_colors?: Record<string, string> | null;
};

export type PanelProduct = {
  sku: string;
  nombre: string;
  descripcion: string;
  precio: number;
  /** Precio de oferta en unidades; solo si es menor que `precio`. */
  precioOferta?: number;
  moneda: "USD";
  categoria: string;
  opciones: string[];
  imagenSrc: string;
  /** Todas las fotos (https) en orden; la ficha pinta una galería si hay más de una. */
  imagenes: string[];
  /** Tallas (o combinaciones «Negro|M» si hay colores) agotadas: la ficha las muestra «agotada» y no se pueden elegir. */
  opcionesAgotadas: string[];
  /** Colores del producto, en orden; vacío en los productos de siempre. */
  colores: string[];
  /** Tallas sin los colores (en los de siempre, todas las opciones). */
  tallas: string[];
  /** Fotos de cada color, en orden; las que no están aquí sirven para todos los colores. */
  fotosPorColor: Record<string, string[]>;
  imagenAlt: string;
};

/** Tallas, colores… en una sola lista, que es lo que muestra hoy la ficha del producto. */
function flatOptions(options: PanelRow["options"]): string[] {
  const out: string[] = [];
  for (const values of Object.values(options ?? {})) {
    if (Array.isArray(values)) {
      for (const v of values) {
        const t = String(v).trim();
        if (t) out.push(t);
      }
    }
  }
  return out;
}

/** Los valores de las opciones, sin la lista de colores. */
function sizeOptions(options: PanelRow["options"]): string[] {
  const { [COLORS_KEY]: _colors, ...rest } = options ?? {};
  return flatOptions(rest);
}

/** Fotos de cada color: solo https de la galería y de colores que el producto sigue teniendo. */
function photosByColor(
  r: PanelRow,
  photos: string[],
  colors: string[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const url of photos) {
    const color = r.image_colors?.[url];
    if (typeof color === "string" && colors.includes(color)) {
      (out[color] ??= []).push(url);
    }
  }
  return out;
}

/** Fotos https en orden; sin lista, la foto única de `image_url`. */
function photoList(r: PanelRow): string[] {
  const source =
    Array.isArray(r.image_urls) && r.image_urls.length > 0
      ? r.image_urls
      : r.image_url
        ? [r.image_url]
        : [];
  return source.filter(
    (u) => typeof u === "string" && u.startsWith("https://"),
  );
}

export function mapPanelProducts(rows: PanelRow[]): PanelProduct[] {
  return rows
    .filter((r) => r.stock !== 0)
    .map((r) => {
      const imagenes = photoList(r);
      const opciones = flatOptions(r.options);
      const colores = flatOptions({
        [COLORS_KEY]: r.options?.[COLORS_KEY] ?? [],
      });
      const validas = [...opciones, ...variantKeys(r.options ?? {})];
      return {
        sku: r.sku,
        nombre: r.name,
        descripcion: r.description ?? "",
        precio: r.price_minor / 100,
        ...(typeof r.sale_price_minor === "number" &&
        r.sale_price_minor > 0 &&
        r.sale_price_minor < r.price_minor
          ? { precioOferta: r.sale_price_minor / 100 }
          : {}),
        // El tipo de moneda de la tienda es fijo; el formato lo da PRICE_LOCALE.
        moneda: "USD" as const,
        // La categoría es libre; sin ella, «Otros» (la tienda no pinta un filtro vacío).
        categoria: r.category?.trim() ? r.category.trim() : "Otros",
        opciones,
        imagenSrc: imagenes[0] ?? "/images/demo-bread.svg",
        imagenes,
        opcionesAgotadas: (r.sold_out_options ?? []).filter((o) =>
          validas.includes(o),
        ),
        colores,
        tallas: sizeOptions(r.options),
        fotosPorColor: photosByColor(r, imagenes, colores),
        imagenAlt: r.name,
      };
    });
}

export async function fetchPanelCatalog(
  env: { url: string; anonKey: string; tenantId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<PanelRow[]> {
  const res = await fetchImpl(
    `${env.url.replace(/\/+$/, "")}/rest/v1/rpc/panel_store_catalog`,
    {
      method: "POST",
      headers: {
        apikey: env.anonKey,
        authorization: `Bearer ${env.anonKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ p_tenant_id: env.tenantId }),
    },
  );
  if (!res.ok) throw new Error(`panel_store_catalog_failed_${res.status}`);
  const rows: unknown = await res.json();
  if (!Array.isArray(rows)) throw new Error("panel_store_catalog_bad_response");
  return rows as PanelRow[];
}

/** Claves de la hoja Config que el dueño edita en «Ajustes» (las mismas que lee `mapStore`). */
export type PanelSettings = Partial<
  Record<
    | "nombre_negocio"
    | "mensaje_bienvenida"
    | "horarios"
    | "direccion"
    | "whatsapp"
    | "texto_pago"
    | "portada_url",
    string
  >
>;

/** Datos de la tienda de un negocio del panel; `null` si no hay ajustes. */
export async function fetchPanelSettings(
  env: { url: string; anonKey: string; tenantId: string },
  fetchImpl: typeof fetch = fetch,
): Promise<PanelSettings | null> {
  const res = await fetchImpl(
    `${env.url.replace(/\/+$/, "")}/rest/v1/rpc/panel_store_settings`,
    {
      method: "POST",
      headers: {
        apikey: env.anonKey,
        authorization: `Bearer ${env.anonKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ p_tenant_id: env.tenantId }),
    },
  );
  if (!res.ok) throw new Error(`panel_store_settings_failed_${res.status}`);
  const body: unknown = await res.json();
  if (body === null) return null;
  if (typeof body !== "object" || Array.isArray(body)) {
    throw new Error("panel_store_settings_bad_response");
  }
  return body as PanelSettings;
}

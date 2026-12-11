import {
  uploadPhotoVariants,
  type UploadAnswer,
} from "@local-saas-engine/core/photo-upload";
import { ownerFetch } from "./api";
import type { ProductBody } from "@local-saas-engine/core/product-form";

export type CatalogProduct = {
  sku: string;
  name: string;
  priceMinor: number;
  /** Precio de oferta (menor que el precio); null = sin oferta. */
  salePriceMinor: number | null;
  /** Avisar cuando el total baje de esta cantidad; null = sin aviso. */
  lowStockAlert: number | null;
  currency: string;
  category: string | null;
  description: string;
  options: Record<string, string[]>;
  imageUrl: string;
  imageUrls: string[];
  /** Foto → color; una foto que no aparece sirve para todos los colores. */
  imageColors: Record<string, string>;
  active: boolean;
  stock: number | null;
  /** Cantidad por variante («S», «Negro» o «Negro|S»); null = una sola cantidad. */
  optionStock: Record<string, number> | null;
  updatedAt: string;
};

export function fetchCatalog(): Promise<{
  products: CatalogProduct[];
  updatedAt: string | null;
}> {
  return ownerFetch("/catalog");
}

export function createProduct(body: ProductBody): Promise<{ sku: string }> {
  return ownerFetch("/catalog", { method: "POST", body: JSON.stringify(body) });
}

export function updateProduct(
  sku: string,
  body: ProductBody,
): Promise<{ sku: string }> {
  return ownerFetch(`/catalog/${encodeURIComponent(sku)}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });
}

export function deleteProduct(
  sku: string,
): Promise<{ status: "deleted" | "archived" }> {
  return ownerFetch(`/catalog/${encodeURIComponent(sku)}`, {
    method: "DELETE",
  });
}

/** Reduce la foto a tres tamaños, los sube a R2 y devuelve la dirección de la de 800 px. */
export function uploadPhoto(file: File | Blob): Promise<string> {
  return uploadPhotoVariants(file, (body) =>
    ownerFetch<UploadAnswer>("/catalog/photo-url", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );
}

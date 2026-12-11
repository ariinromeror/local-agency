import { ownerFetch } from "./api";
import type { PublishStatus } from "./publish-state";

/** `GET /publish/status`: el mismo estado que ya usan Catálogo y Ajustes. */
export function fetchPublishStatus(): Promise<PublishStatus> {
  return ownerFetch<PublishStatus>("/publish/status");
}

/** `POST /publish`: pide publicar la tienda (el mismo endpoint de siempre; solo se llama desde Publicar). */
export function publishStore(): Promise<{ status: string }> {
  return ownerFetch("/publish", { method: "POST" });
}

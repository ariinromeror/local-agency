/**
 * Arranque del script de la vista previa. Lo añade a cada página astro.config.mjs, solo cuando
 * STORE_PREVIEW=1: en el build de una tienda real este archivo no se empaqueta.
 */
import { startStorePreview } from "./store-preview-client";

startStorePreview();

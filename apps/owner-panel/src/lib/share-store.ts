type Clip = Pick<Clipboard, "writeText">;
export type ShareResult = "shared" | "cancelled" | "copied" | "blocked";

/** Copia el enlace; sin permiso o sin portapapeles → «blocked» (la pantalla lo deja seleccionado). */
export async function copyLink(
  url: string,
  clipboard: Clip | undefined,
): Promise<"copied" | "blocked"> {
  if (!clipboard) return "blocked";
  try {
    await clipboard.writeText(url);
    return "copied";
  } catch {
    return "blocked";
  }
}

/** Hoja de compartir del aparato; sin ella, o si falla, copia. Cerrar la hoja no es un fallo. */
export async function shareLink(
  url: string,
  title: string,
  deps: { share?: (data: ShareData) => Promise<void>; clipboard?: Clip },
): Promise<ShareResult> {
  if (deps.share) {
    try {
      await deps.share({ title, url });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
    }
  }
  return copyLink(url, deps.clipboard);
}

export function shareStatusText(r: ShareResult): string {
  if (r === "copied") return "Enlace copiado.";
  if (r === "blocked") {
    return "Tu navegador no dejó copiar. El enlace quedó seleccionado: cópialo a mano.";
  }
  return "";
}

export function qrFileName(slug: string): string {
  return `qr-${slug}.png`;
}

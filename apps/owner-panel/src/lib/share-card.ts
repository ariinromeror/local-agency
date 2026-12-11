import { byId } from "./panel-common";
import { drawQr, qrMatrix, qrPath, qrPngSize } from "./qr";
import {
  copyLink,
  qrFileName,
  shareLink,
  shareStatusText,
  type ShareResult,
} from "./share-store";
import type { Me } from "./shell";

const SVG_NS = "http://www.w3.org/2000/svg";

/** El QR como SVG, armado con `createElementNS` (nunca con HTML). */
function qrSvg(matrix: boolean[][]): SVGSVGElement {
  const { size, d } = qrPath(matrix);
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", "block h-auto w-full");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Código QR de tu tienda");
  svg.setAttribute("shape-rendering", "crispEdges");
  const bg = document.createElementNS(SVG_NS, "rect");
  bg.setAttribute("width", String(size));
  bg.setAttribute("height", String(size));
  bg.setAttribute("fill", "#ffffff");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "#000000");
  svg.append(bg, path);
  return svg;
}

function downloadQr(matrix: boolean[][], slug: string): void {
  const { scale, px } = qrPngSize(matrix.length);
  const canvas = document.createElement("canvas");
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  drawQr(ctx, matrix, scale);
  canvas.toBlob((blob) => {
    if (!blob) return;
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = qrFileName(slug);
    document.body.append(link);
    link.click();
    link.remove();
    // Se suelta después: algunos navegadores empiezan la descarga de forma asíncrona.
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }, "image/png");
}

/** Tarjeta «Comparte tu tienda» de Inicio: enlace, QR y tres botones. `show` se llama en cada carga. */
export function initShareCard(): { show(me: Me): void } {
  const empty = byId("share-empty");
  const body = byId("share-body");
  const qr = byId("share-qr");
  const urlText = byId("share-url");
  const status = byId("share-status");
  let current: { url: string; slug: string; title: string } | null = null;
  let matrix: boolean[][] = [];

  function say(result: ShareResult): void {
    status.textContent = shareStatusText(result);
    if (result === "blocked") {
      // Sin permiso para copiar: el enlace queda seleccionado para copiarlo a mano.
      getSelection()?.selectAllChildren(urlText);
    }
  }

  byId("share-copy").addEventListener("click", () => {
    if (!current) return;
    void copyLink(current.url, navigator.clipboard).then(say);
  });
  byId("share-native").addEventListener("click", () => {
    if (!current) return;
    void shareLink(current.url, current.title, {
      share:
        typeof navigator.share === "function"
          ? (data) => navigator.share(data)
          : undefined,
      clipboard: navigator.clipboard,
    }).then(say);
  });
  byId("share-download").addEventListener("click", () => {
    if (current) downloadQr(matrix, current.slug);
  });

  return {
    show(me) {
      const url = me.tenant.storeUrl;
      empty.hidden = url !== null;
      body.hidden = url === null;
      if (url === null) {
        current = null;
        return;
      }
      if (current?.url !== url) {
        matrix = qrMatrix(url);
        qr.replaceChildren(qrSvg(matrix));
        urlText.textContent = url;
        status.textContent = "";
      }
      current = { url, slug: me.tenant.slug, title: me.tenant.name };
    },
  };
}

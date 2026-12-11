import qrcode from "qrcode-generator";

/** Módulos blancos de margen por lado (el mínimo que piden los lectores de QR). */
const MARGIN = 4;
const TARGET_PX = 1024;

/** Cuadrícula del QR (true = módulo negro), con corrección de errores «M» y tamaño automático. */
export function qrMatrix(text: string): boolean[][] {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  return Array.from({ length: n }, (_, r) =>
    Array.from({ length: n }, (_, c) => qr.isDark(r, c)),
  );
}

/** Trazo SVG: un cuadrado de 1×1 por módulo negro, desplazado por el margen. */
export function qrPath(matrix: boolean[][]): { size: number; d: string } {
  let d = "";
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) d += `M${c + MARGIN} ${r + MARGIN}h1v1h-1z`;
    }),
  );
  return { size: matrix.length + MARGIN * 2, d };
}

/** Tamaño del PNG: escala entera para que mida 1024 px o más. */
export function qrPngSize(moduleCount: number): { scale: number; px: number } {
  const total = moduleCount + MARGIN * 2;
  const scale = Math.ceil(TARGET_PX / total);
  return { scale, px: scale * total };
}

type QrContext = {
  fillStyle: string | CanvasGradient | CanvasPattern;
  fillRect(x: number, y: number, w: number, h: number): void;
};

/** Dibuja el QR en un canvas: fondo blanco, módulos negros, con margen. */
export function drawQr(
  ctx: QrContext,
  matrix: boolean[][],
  scale: number,
): void {
  const full = (matrix.length + MARGIN * 2) * scale;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, full, full);
  ctx.fillStyle = "#000000";
  matrix.forEach((row, r) =>
    row.forEach((dark, c) => {
      if (dark) {
        ctx.fillRect((c + MARGIN) * scale, (r + MARGIN) * scale, scale, scale);
      }
    }),
  );
}

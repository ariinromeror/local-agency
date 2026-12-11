import type { BulkIssue } from "@local-saas-engine/core/bulk-photos";
import type { BulkState } from "@local-saas-engine/core/bulk-queue";

type Kind = BulkIssue["kind"];

const GROUP: Record<Kind, string> = {
  no_photo: "Sin foto",
  orphan_photo: "Fotos sin producto",
  row_error: "Con error",
  duplicate_sku: "SKU repetido",
  exists: "Ya existen, se actualizan",
  too_many_photos: "Más de 6 fotos",
};

export function issueGroupTitle(kind: Kind, count: number): string {
  return `${GROUP[kind]} (${count})`;
}

/** Texto si las fotos nuevas no caben en lo que le queda al negocio; null si caben. */
export function quotaText(left: number, needed: number): string | null {
  if (needed <= left) return null;
  const n = Math.max(0, left);
  return `Este negocio solo puede subir ${n} ${n === 1 ? "foto" : "fotos"} más. Sube su tope en la ficha.`;
}

export function progressText(p: {
  photosDone: number;
  photosTotal: number;
  rowsDone: number;
  rowsTotal: number;
}): string {
  return `Subiendo fotos ${p.photosDone} de ${p.photosTotal} · Guardando productos ${p.rowsDone} de ${p.rowsTotal}`;
}

export function doneText(c: {
  created: number;
  updated: number;
  failed: number;
}): string {
  return `Listo: ${c.created} creados, ${c.updated} actualizados, ${c.failed} con error`;
}

export function resumeText(
  state: Pick<BulkState, "photos" | "savedLines">,
): string {
  const photos = Object.keys(state.photos).length;
  return `Hay una carga a medias (${photos} fotos, ${state.savedLines.length} productos). Vuelve a elegir la carpeta de fotos para seguir.`;
}

export function uploadErrorText(code: string): string {
  switch (code) {
    case "photo_quota_reached":
      return "Este negocio llegó a su tope de fotos. Sube su tope en la ficha y sigue donde quedó.";
    case "photo_too_large":
      return "Una foto pesa demasiado. Redúcela y vuelve a elegirla.";
    case "upload_failed":
      return "Se cortó la conexión al subir una foto. Se reintenta sola; si sigue, pulsa «Seguir donde quedó».";
    default:
      return code;
  }
}

/** Texto de un .csv o de lo pegado → celdas. El separador (tab, `;` o `,`) se deduce de la primera línea. */
export function parseDelimited(text: string): string[][] {
  const clean = text.replace(/^\u{FEFF}/u, "");
  const first = clean.split("\n", 1)[0] ?? "";
  const count = (c: string) => first.split(c).length - 1;
  const delimiter =
    count("\t") > 0 ? "\t" : count(";") > count(",") ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let atStart = true;
  const endCell = () => {
    row.push(cell.trim());
    cell = "";
    atStart = true;
  };
  const endRow = () => {
    endCell();
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
  };
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (clean.charAt(i + 1) === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && atStart) {
      quoted = true;
      atStart = false;
    } else if (ch === delimiter) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") {
      cell += ch;
      atStart = false;
    }
  }
  if (cell !== "" || row.length > 0) endRow();
  return rows;
}

/** Huella corta de la lista (FNV-1a): identifica «esta misma lista» al reanudar. */
export function hashCells(cells: readonly (readonly string[])[]): string {
  const text = JSON.stringify(cells);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

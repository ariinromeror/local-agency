import { ownerFetch } from "./api";
import type { SalesResult } from "./sales-view";

/** Ventas entre dos días del negocio (los dos incluidos), calculadas en el servidor. */
export function fetchSales(from: string, to: string): Promise<SalesResult> {
  const query = new URLSearchParams({ from, to });
  return ownerFetch<SalesResult>(`/sales?${query}`);
}

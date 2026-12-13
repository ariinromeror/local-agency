import { ownerFetch } from "./api";
import type { Summary } from "./hoy-data";

export const fetchMonthSummary = (
  month: string,
): Promise<{ month: string; summary: Summary }> =>
  ownerFetch(`/kitchen/month?month=${encodeURIComponent(month)}`);

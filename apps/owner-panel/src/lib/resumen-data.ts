import { ownerFetch } from "./api";
import type { Summary } from "./hoy-data";

export const monthPath = (month: string): string =>
  `/kitchen/month?month=${encodeURIComponent(month)}`;

export type MonthSummary = { month: string; summary: Summary };

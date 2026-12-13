import { dayInZone } from "@local-saas-engine/core/local-day";
import { requireTimezone, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import {
  listDishes,
  listReservations,
  listStock,
  listVerdicts,
  type Dish,
  type Reservation,
  type StockItem,
} from "./kitchen.js";
import { callRpc } from "./supabase.js";

/**
 * «Hoy» y «Resumen del mes» de Mi Cocina. Las cifras salen SIEMPRE de la función SQL
 * `kitchen_period_summary` (D8): aquí no se suma ni se resta nada.
 */

export type Summary = {
  soldMinor: number;
  dishesSold: number;
  ingredientsCostMinor: number;
  expensesMinor: number;
  boughtMinor: number;
  earnedMinor: number;
  reservations: number;
};

export type Alert = {
  kind: "sin-ingrediente" | "plato-rojo" | "reserva-pendiente";
  text: string;
  href: string;
};

const MAX_ALERTS = 3;
const FIELDS: (keyof Summary)[] = [
  "soldMinor",
  "dishesSold",
  "ingredientsCostMinor",
  "expensesMinor",
  "boughtMinor",
  "earnedMinor",
  "reservations",
];

function toSummary(raw: unknown): Summary {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("kitchen_period_summary: bad answer");
  }
  const row = raw as Record<string, unknown>;
  const out = {} as Summary;
  for (const key of FIELDS) {
    const v = row[key];
    if (typeof v !== "number" || !Number.isSafeInteger(v)) {
      throw new Error(`kitchen_period_summary: bad ${key}`);
    }
    out[key] = v;
  }
  return out;
}

async function periodSummary(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  from: string,
  to: string,
  fetchImpl: typeof fetch,
): Promise<Summary> {
  return toSummary(
    await callRpc(fetchImpl, env, "kitchen_period_summary", {
      p_tenant: ctx.tenantId,
      p_from: from,
      p_to: to,
    }),
  );
}

/** `2026-12` → `2026-12-31` (con febrero bisiesto). */
function lastDayOf(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

export async function monthSummary(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  month: string,
  fetchImpl: typeof fetch,
): Promise<{ month: string; summary: Summary }> {
  return {
    month,
    summary: await periodSummary(
      env,
      ctx,
      `${month}-01`,
      lastDayOf(month),
      fetchImpl,
    ),
  };
}

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

/** 1) Ingredientes llevados que no alcanzan para una ración de algún plato. */
function soldOutAlerts(stock: StockItem[], dishes: Dish[]): Alert[] {
  const alerts: Alert[] = [];
  for (const item of stock) {
    if (!item.tracked) continue;
    const blocked = dishes.filter((d) =>
      d.items.some(
        (line) =>
          line.ingredientId === item.ingredientId &&
          item.onHand < line.quantity,
      ),
    ).length;
    if (blocked === 0) continue;
    const lead = item.onHand <= 0 ? "Se acabó" : "No alcanza";
    alerts.push({
      kind: "sin-ingrediente",
      text: `${lead} ${item.name.toLowerCase()}: ${plural(blocked, "plato agotado", "platos agotados")}`,
      href: "/compras",
    });
  }
  return alerts;
}

/** Hoy: cifras del día, reservas de hoy (sin canceladas) y hasta 3 avisos en el orden D9. */
export async function todayView(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  now: number,
  fetchImpl: typeof fetch,
): Promise<{
  day: string;
  summary: Summary;
  reservations: Reservation[];
  alerts: Alert[];
}> {
  const day = dayInZone(now, requireTimezone(ctx));
  const [summary, booked, stock, dishes, verdicts] = await Promise.all([
    periodSummary(env, ctx, day, day, fetchImpl),
    listReservations(env, ctx, day, fetchImpl),
    listStock(env, ctx, fetchImpl),
    listDishes(env, ctx, fetchImpl),
    listVerdicts(env, ctx, now, fetchImpl),
  ]);
  const reservations = booked.reservations.filter(
    (r) => r.status !== "cancelada",
  );
  const pending = reservations.filter((r) => r.status === "pendiente").length;
  const alerts: Alert[] = [
    ...soldOutAlerts(stock.items, dishes.dishes),
    ...verdicts.dishes
      .filter((d) => d.verdict.light === "rojo")
      .map((d): Alert => ({
        kind: "plato-rojo",
        text: `${d.name} te hace perder dinero`,
        href: "/platos",
      })),
    ...(pending > 0
      ? [
          {
            kind: "reserva-pendiente",
            text: `Tienes ${plural(pending, "reserva", "reservas")} por confirmar hoy`,
            href: "/reservas",
          } satisfies Alert,
        ]
      : []),
  ].slice(0, MAX_ALERTS);
  return { day, summary, reservations, alerts };
}

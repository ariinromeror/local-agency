import { dayInZone, isDay } from "@local-saas-engine/core/local-day";
import {
  parseReservationFields,
  type ReservationFields,
} from "@local-saas-engine/core/reservation-input";
import { ApiError } from "./http.js";

/** Mi Cocina: validación de los cuerpos de /kitchen/*. Límites copiados de la migración 20261213120000. */

const UNITS = ["kg", "l", "ud"] as const;
export const EXPENSE_KINDS = [
  "luz",
  "agua",
  "gas",
  "nominas",
  "otros",
] as const;
type Unit = (typeof UNITS)[number];
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

export type IngredientInput = {
  name: string;
  unit: Unit;
  /** null = todavía sin precio (cuenta como coste 0 y la pantalla avisa). */
  priceMinor: number | null;
  /** % que se aprovecha, 1–100. */
  yieldPct: number;
  /** Dónde se compra (1–40 letras) o null. */
  buyAt: string | null;
};
type DishItemInput = { ingredientId: string; quantity: number };
export type DishInput = {
  name: string;
  salePriceMinor: number;
  items: DishItemInput[];
  /** «Se ve en la web». Ausente = no se toca (un plato nuevo nace visible). */
  showOnWeb?: boolean;
};
export type ExpenseInput = {
  kind: ExpenseKind;
  amountMinor: number;
  spentOn: string;
  note: string | null;
};

const RESERVATION_STATUSES = [
  "pendiente",
  "confirmada",
  "llego",
  "cancelada",
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];
export type ReservationInput = ReservationFields;

const MAX_PRICE_MINOR = 100_000_000;
const MAX_AMOUNT_MINOR = 1_000_000_000;
const MAX_QUANTITY = 100_000;
const MAX_NAME = 80;
const MAX_NOTE = 200;
/** Líneas por plato: con 4 KB de cuerpo caben de sobra. */
const MAX_ITEMS = 40;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

function bad(field: string): never {
  throw new ApiError("invalid_kitchen", 400, field);
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== "boolean") bad(field);
  return v;
}

function object(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError("invalid_body", 400);
  }
  return raw as Record<string, unknown>;
}

function name(v: unknown): string {
  if (typeof v !== "string") bad("name");
  const out = v.trim();
  if (out.length < 1 || out.length > MAX_NAME) bad("name");
  return out;
}

function intIn(v: unknown, min: number, max: number, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    bad(field);
  }
  return v;
}

function oneOf<T extends string>(
  v: unknown,
  list: readonly T[],
  field: string,
): T {
  if (typeof v !== "string" || !(list as readonly string[]).includes(v)) {
    bad(field);
  }
  return v as T;
}

/** Cantidad > 0, ≤ 100000 y con 3 decimales como mucho (la columna es numeric(12,3)). */
function quantity(v: unknown, field = "items"): number {
  if (typeof v !== "number" || !Number.isFinite(v)) bad(field);
  const thousandths = Math.round(v * 1000);
  if (Math.abs(v * 1000 - thousandths) > 1e-6) bad(field);
  if (thousandths <= 0 || v > MAX_QUANTITY) bad(field);
  return thousandths / 1000;
}

export function parseIngredientInput(raw: unknown): IngredientInput {
  const o = object(raw);
  return {
    name: name(o["name"]),
    unit: oneOf(o["unit"], UNITS, "unit"),
    priceMinor:
      o["priceMinor"] === null
        ? null
        : intIn(o["priceMinor"], 0, MAX_PRICE_MINOR, "priceMinor"),
    yieldPct:
      o["yieldPct"] === undefined
        ? 100
        : intIn(o["yieldPct"], 1, 100, "yieldPct"),
    buyAt: buyAt(o["buyAt"]),
  };
}

function buyAt(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") bad("buyAt");
  const out = v.trim();
  if (out.length === 0) return null;
  if (out.length > 40) bad("buyAt");
  return out;
}

export function parseDishInput(raw: unknown): DishInput {
  const o = object(raw);
  const list = o["items"];
  if (!Array.isArray(list) || list.length > MAX_ITEMS) bad("items");
  const seen = new Set<string>();
  const items = list.map((entry): DishItemInput => {
    if (entry === null || typeof entry !== "object") bad("items");
    const e = entry as Record<string, unknown>;
    const id = e["ingredientId"];
    if (typeof id !== "string" || !isUuid(id)) bad("items");
    const key = id.toLowerCase();
    if (seen.has(key)) bad("items");
    seen.add(key);
    return { ingredientId: key, quantity: quantity(e["quantity"]) };
  });
  return {
    name: name(o["name"]),
    salePriceMinor: intIn(
      o["salePriceMinor"],
      0,
      MAX_PRICE_MINOR,
      "salePriceMinor",
    ),
    items,
    ...(o["showOnWeb"] === undefined
      ? {}
      : { showOnWeb: bool(o["showOnWeb"], "showOnWeb") }),
  };
}

export function parseExpenseInput(raw: unknown): ExpenseInput {
  const o = object(raw);
  const spentOn = o["spentOn"];
  if (typeof spentOn !== "string" || !isDay(spentOn)) bad("spentOn");
  const rawNote = o["note"];
  let note: string | null = null;
  if (rawNote !== undefined && rawNote !== null) {
    if (typeof rawNote !== "string") bad("note");
    const trimmed = rawNote.trim();
    if (trimmed.length > MAX_NOTE) bad("note");
    note = trimmed === "" ? null : trimmed;
  }
  return {
    kind: oneOf(o["kind"], EXPENSE_KINDS, "kind"),
    amountMinor: intIn(o["amountMinor"], 1, MAX_AMOUNT_MINOR, "amountMinor"),
    spentOn,
    note,
  };
}

const MAX_MONTHLY_DISHES = 1_000_000;

/** «Platos al mes» que estima el dueño: entero de 1 a 1 000 000. */
export function parseSettingsInput(raw: unknown): {
  monthlyDishesEstimate: number;
} {
  const o = object(raw);
  return {
    monthlyDishesEstimate: intIn(
      o["monthlyDishesEstimate"],
      1,
      MAX_MONTHLY_DISHES,
      "monthlyDishesEstimate",
    ),
  };
}

/** `?month=YYYY-MM`; sin él, el mes de hoy en la zona horaria del negocio. */
export function parseMonth(
  value: string | null,
  timezone: string,
  now: number,
): string {
  if (value === null) return dayInZone(now, timezone).slice(0, 7);
  if (!MONTH_RE.test(value) || !isDay(`${value}-01`)) {
    throw new ApiError("invalid_month", 400);
  }
  return value;
}

export function parseReservationInput(raw: unknown): ReservationInput {
  const parsed = parseReservationFields(raw);
  if (!parsed.ok) {
    if (parsed.field === "body") throw new ApiError("invalid_body", 400);
    bad(parsed.field);
  }
  return parsed.value;
}

export function parseReservationStatus(raw: unknown): ReservationStatus {
  return oneOf(object(raw)["status"], RESERVATION_STATUSES, "status");
}

/** `?day=YYYY-MM-DD`; sin él, hoy en la zona horaria del negocio. */
export function parseDayParam(
  value: string | null,
  timezone: string,
  now: number,
): string {
  if (value === null) return dayInZone(now, timezone);
  if (!isDay(value)) throw new ApiError("invalid_day", 400);
  return value;
}

export type PurchaseInput = {
  ingredientId: string;
  quantity: number;
  totalMinor: number;
};

function uuidField(v: unknown, field: string): string {
  if (typeof v !== "string" || !isUuid(v)) bad(field);
  return v.toLowerCase();
}

/** El precio por unidad (total ÷ cantidad) no puede pasar del tope de la base: si no, sería un 500. */
function unitPriceOk(totalMinor: number, qty: number, field: string): void {
  if (Math.round(totalMinor / qty) > MAX_PRICE_MINOR) bad(field);
}

/** «Compré»: qué ingrediente, cuánto y cuánto pagué en total. */
export function parsePurchaseInput(raw: unknown): PurchaseInput {
  const o = object(raw);
  const qty = quantity(o["quantity"], "quantity");
  const totalMinor = intIn(o["totalMinor"], 0, MAX_AMOUNT_MINOR, "totalMinor");
  unitPriceOk(totalMinor, qty, "totalMinor");
  return {
    ingredientId: uuidField(o["ingredientId"], "ingredientId"),
    quantity: qty,
    totalMinor,
  };
}

export type SaleInput = { dishId: string; qty: number };

/** «Vender»: un plato y cuántas raciones (1 si no se dice). */
export function parseSaleInput(raw: unknown): SaleInput {
  const o = object(raw);
  const qty = o["qty"];
  return {
    dishId: uuidField(o["dishId"], "dishId"),
    qty: qty === undefined ? 1 : intIn(qty, 1, 100, "qty"),
  };
}

/** «Avísame cuando queden…»: una cantidad > 0 o null para quitarlo. */
export function parseMinInput(raw: unknown): { minQuantity: number | null } {
  const v = object(raw)["minQuantity"];
  if (v === null) return { minQuantity: null };
  return { minQuantity: quantity(v, "minQuantity") };
}

export type CountInput = {
  counts: { ingredientId: string; quantity: number }[];
};

/** Cantidad ≥ 0 con 3 decimales como mucho (0 = «ya no queda nada»). */
function quantityOrZero(v: unknown, field: string): number {
  if (v === 0) return 0;
  return quantity(v, field);
}

/** «Contar lo que hay»: una cantidad por ingrediente (1–200 líneas). */
export function parseCountInput(raw: unknown): CountInput {
  const list = object(raw)["counts"];
  if (!Array.isArray(list) || list.length < 1 || list.length > 200) {
    bad("counts");
  }
  return {
    counts: list.map((entry) => {
      if (entry === null || typeof entry !== "object") bad("counts");
      const e = entry as Record<string, unknown>;
      return {
        ingredientId: uuidField(e["ingredientId"], "counts"),
        quantity: quantityOrZero(e["quantity"], "counts"),
      };
    }),
  };
}

export type PurchasesInput = {
  items: {
    ingredientId: string;
    quantity: number;
    totalMinor: number | null;
  }[];
};

/** «Ya compré» de la lista: varias compras de golpe; el total puede quedar sin poner. */
export function parsePurchasesInput(raw: unknown): PurchasesInput {
  const list = object(raw)["items"];
  if (!Array.isArray(list) || list.length < 1 || list.length > 100) {
    bad("items");
  }
  return {
    items: list.map((entry) => {
      if (entry === null || typeof entry !== "object") bad("items");
      const e = entry as Record<string, unknown>;
      const qty = quantity(e["quantity"], "items");
      const totalMinor =
        e["totalMinor"] === null
          ? null
          : intIn(e["totalMinor"], 0, MAX_AMOUNT_MINOR, "items");
      if (totalMinor !== null) unitPriceOk(totalMinor, qty, "items");
      return {
        ingredientId: uuidField(e["ingredientId"], "items"),
        quantity: qty,
        totalMinor,
      };
    }),
  };
}

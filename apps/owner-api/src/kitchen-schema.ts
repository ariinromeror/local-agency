import { dayInZone, isDay } from "@local-saas-engine/core/local-day";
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

export type IngredientInput = { name: string; unit: Unit; priceMinor: number };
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
export type ReservationInput = {
  name: string;
  phone: string;
  day: string;
  time: string;
  people: number;
  note: string | null;
};

const MAX_PRICE_MINOR = 100_000_000;
const MAX_AMOUNT_MINOR = 1_000_000_000;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_RE = /^\+?\d{5,19}$/;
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
    priceMinor: intIn(o["priceMinor"], 0, MAX_PRICE_MINOR, "priceMinor"),
  };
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

function optionalNote(v: unknown): string | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") bad("note");
  const trimmed = v.trim();
  if (trimmed.length > MAX_NOTE) bad("note");
  return trimmed === "" ? null : trimmed;
}

export function parseReservationInput(raw: unknown): ReservationInput {
  const o = object(raw);
  const day = o["day"];
  if (typeof day !== "string" || !isDay(day)) bad("day");
  const time = o["time"];
  if (typeof time !== "string" || !TIME_RE.test(time)) bad("time");
  const phone = o["phone"];
  if (typeof phone !== "string") bad("phone");
  const cleanPhone = phone.replace(/\s+/g, "");
  if (!PHONE_RE.test(cleanPhone)) bad("phone");
  return {
    name: name(o["name"]),
    phone: cleanPhone,
    day,
    time,
    people: intIn(o["people"], 1, 50, "people"),
    note: optionalNote(o["note"]),
  };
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

/** «Compré»: qué ingrediente, cuánto y cuánto pagué en total. */
export function parsePurchaseInput(raw: unknown): PurchaseInput {
  const o = object(raw);
  return {
    ingredientId: uuidField(o["ingredientId"], "ingredientId"),
    quantity: quantity(o["quantity"], "quantity"),
    totalMinor: intIn(o["totalMinor"], 0, MAX_AMOUNT_MINOR, "totalMinor"),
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

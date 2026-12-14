import {
  dishVerdict,
  pickDishesPerMonth,
  pickFixedCosts,
  shareOfFixedCosts,
  type Verdict,
} from "@local-saas-engine/core/kitchen-verdict";
import {
  grossQuantity,
  lineCostMinor,
} from "@local-saas-engine/core/kitchen-yield";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import {
  EXPENSE_KINDS,
  type DishInput,
  type ExpenseInput,
  type ExpenseKind,
  type CountInput,
  type IngredientInput,
  type PurchasesInput,
  type PurchaseInput,
  type ReservationInput,
  type ReservationStatus,
  type SaleInput,
} from "./kitchen-schema.js";
import { requireTimezone } from "./auth.js";
import { callRpc, supabaseFetch } from "./supabase.js";
import { dayInZone } from "@local-saas-engine/core/local-day";

/**
 * Mi Cocina (rubro Restaurante): ingredientes, platos con sus líneas y gastos del negocio.
 * Todo va con la clave service_role y SIEMPRE filtrado por `ctx.tenantId` (el negocio de la sesión).
 * Diseño: docs/superpowers/specs/2026-12-13-mi-cocina-design.md
 */

export type Ingredient = {
  id: string;
  name: string;
  unit: string;
  priceMinor: number | null;
  yieldPct: number;
  buyAt: string | null;
  updatedAt: string;
};
export type Dish = {
  id: string;
  name: string;
  salePriceMinor: number;
  /** Cantidad en la unidad del ingrediente. El coste lo calcula el panel. */
  items: { ingredientId: string; quantity: number }[];
  /** «Se ve en la web». */
  showOnWeb: boolean;
  updatedAt: string;
};
export type Expense = {
  id: string;
  kind: string;
  amountMinor: number;
  spentOn: string;
  note: string | null;
  updatedAt: string;
};
export type ExpenseSummary = {
  month: string;
  totals: Record<ExpenseKind, number>;
  totalMinor: number;
};
export type DishSaveResult = {
  status: "saved";
  id: string;
  updatedAt: string;
  /** La carta de la web cambia: el plato nace, se muestra o se oculta. */
  webChanged: boolean;
};

/** Más que suficiente para un restaurante; Supabase corta en 1000 filas de todos modos. */
const LIST_LIMIT = 500;
const MONTH_LIMIT = 1000;
const ING_SELECT = "id,name,unit,price_minor,yield_pct,buy_at,updated_at";
const DISH_SELECT =
  "id,name,sale_price_minor,show_on_web,updated_at," +
  "kitchen_dish_items!kitchen_dish_items_dish_fk(ingredient_id,quantity)";
const EXP_SELECT = "id,kind,amount_minor,spent_on,note,updated_at";
const RETURN_ROWS = { prefer: "return=representation" };

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function text(v: unknown, field: string): string {
  if (typeof v !== "string") throw new Error(`kitchen: bad ${field}`);
  return v;
}

function int(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new Error(`kitchen: bad ${field}`);
  }
  return v;
}

function num(v: unknown, field: string): number {
  // numeric llega como número en JSON; por si acaso, también como texto.
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) {
    throw new Error(`kitchen: bad ${field}`);
  }
  return n;
}

function writable(ctx: OwnerContext): void {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);
}

/** Lista de filas de PostgREST. Nombre repetido (23505) → 409 `name_in_use`; otro fallo → 503. */
async function rows(res: Response, what: string): Promise<unknown[]> {
  if (!res.ok) {
    if (res.status === 409) {
      const body = asRecord(await res.json().catch(() => null));
      if (body?.["code"] === "23505") throw new ApiError("name_in_use", 409);
    }
    console.error("[owner-api]", `${what}_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error(`${what}: not a list`);
  return body;
}

function table(name: string, ctx: OwnerContext, id?: string): string {
  return (
    `/rest/v1/${name}?tenant_id=eq.${ctx.tenantId}` +
    (id === undefined ? "" : `&id=eq.${id}`)
  );
}

// ---------------------------------------------------------------- ingredientes

function toIngredient(raw: unknown): Ingredient {
  const row = asRecord(raw);
  if (!row) throw new Error("kitchen: bad ingredient");
  return {
    id: text(row["id"], "id"),
    name: text(row["name"], "name"),
    unit: text(row["unit"], "unit"),
    priceMinor:
      row["price_minor"] === null || row["price_minor"] === undefined
        ? null
        : int(row["price_minor"], "price_minor"),
    yieldPct:
      row["yield_pct"] === undefined ? 100 : int(row["yield_pct"], "yield_pct"),
    buyAt: typeof row["buy_at"] === "string" ? row["buy_at"] : null,
    updatedAt: text(row["updated_at"], "updated_at"),
  };
}

function ingredientRow(input: IngredientInput): Record<string, unknown> {
  return {
    name: input.name,
    unit: input.unit,
    price_minor: input.priceMinor,
    yield_pct: input.yieldPct,
    buy_at: input.buyAt,
  };
}

export async function listIngredients(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<{ ingredients: Ingredient[] }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_ingredients", ctx)}&select=${ING_SELECT}&order=name.asc&limit=${LIST_LIMIT}`,
  );
  return {
    ingredients: (await rows(res, "kitchen_ingredients")).map(toIngredient),
  };
}

export async function createIngredient(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: IngredientInput,
  fetchImpl: typeof fetch,
): Promise<Ingredient> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/kitchen_ingredients?select=${ING_SELECT}`,
    {
      method: "POST",
      headers: RETURN_ROWS,
      body: JSON.stringify({
        tenant_id: ctx.tenantId,
        ...ingredientRow(input),
      }),
    },
  );
  const [row] = await rows(res, "kitchen_ingredient_create");
  return toIngredient(row);
}

export async function updateIngredient(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  input: IngredientInput,
  fetchImpl: typeof fetch,
): Promise<Ingredient> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_ingredients", ctx, id)}&select=${ING_SELECT}`,
    {
      method: "PATCH",
      headers: RETURN_ROWS,
      body: JSON.stringify({
        ...ingredientRow(input),
        updated_at: new Date().toISOString(),
      }),
    },
  );
  const [row] = await rows(res, "kitchen_ingredient_update");
  if (row === undefined) throw new ApiError("ingredient_not_found", 404);
  return toIngredient(row);
}

/** «Pan», «Pan y Pizza», «Pan, Pizza y Tarta». */
function spanishList(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

function inUseMessage(dishes: string[]): string {
  if (dishes.length === 1) {
    return `No se puede borrar: este ingrediente se usa en el plato ${dishes[0]}. Quítalo de ese plato primero.`;
  }
  return `No se puede borrar: este ingrediente se usa en ${spanishList(dishes)}. Quítalo de esos platos primero.`;
}

/** Borra el ingrediente; si un plato lo usa → 409 `ingredient_in_use` con los platos en el mensaje. */
export async function deleteIngredient(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  fetchImpl: typeof fetch,
): Promise<{ status: "deleted" }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "delete_kitchen_ingredient", {
      p_tenant: ctx.tenantId,
      p_id: id,
    }),
  );
  const status = out?.["status"];
  if (status === "not_found") throw new ApiError("ingredient_not_found", 404);
  if (status === "in_use") {
    const list = out?.["dishes"];
    const dishes = Array.isArray(list)
      ? list.filter((x): x is string => typeof x === "string")
      : [];
    throw new ApiError(
      "ingredient_in_use",
      409,
      undefined,
      inUseMessage(dishes),
    );
  }
  if (status !== "deleted") {
    throw new Error("delete_kitchen_ingredient: bad answer");
  }
  return { status };
}

// ---------------------------------------------------------------- platos

function toDish(raw: unknown): Dish {
  const row = asRecord(raw);
  if (!row) throw new Error("kitchen: bad dish");
  const lines = row["kitchen_dish_items"];
  return {
    id: text(row["id"], "id"),
    name: text(row["name"], "name"),
    salePriceMinor: int(row["sale_price_minor"], "sale_price_minor"),
    showOnWeb: row["show_on_web"] !== false,
    items: (Array.isArray(lines) ? lines : []).map((line) => {
      const l = asRecord(line);
      return {
        ingredientId: text(l?.["ingredient_id"], "ingredient_id"),
        quantity: num(l?.["quantity"], "quantity"),
      };
    }),
    updatedAt: text(row["updated_at"], "updated_at"),
  };
}

export async function listDishes(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<{ dishes: Dish[] }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_dishes", ctx)}&select=${DISH_SELECT}&order=name.asc&limit=${LIST_LIMIT}`,
  );
  return { dishes: (await rows(res, "kitchen_dishes")).map(toDish) };
}

async function saveDish(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string | null,
  input: DishInput,
  fetchImpl: typeof fetch,
): Promise<DishSaveResult> {
  writable(ctx);
  // Para saber si «se ve en la web» cambió hay que mirar cómo estaba antes de guardar.
  let wasOnWeb = true;
  if (id !== null && input.showOnWeb !== undefined) {
    const res = await supabaseFetch(
      fetchImpl,
      env,
      `${table("kitchen_dishes", ctx, id)}&select=show_on_web`,
    );
    const found = asRecord((await rows(res, "kitchen_dish_web"))[0]);
    if (found) wasOnWeb = found["show_on_web"] !== false;
  }
  const out = asRecord(
    await callRpc(fetchImpl, env, "save_kitchen_dish", {
      p_tenant: ctx.tenantId,
      p_id: id,
      p_name: input.name,
      p_sale_price_minor: input.salePriceMinor,
      p_items: input.items.map((i) => ({
        ingredient_id: i.ingredientId,
        quantity: i.quantity,
      })),
    }),
  );
  const status = out?.["status"];
  if (status === "not_found") throw new ApiError("dish_not_found", 404);
  if (status === "name_in_use") throw new ApiError("name_in_use", 409);
  if (status === "ingredient_not_found") {
    throw new ApiError("ingredient_not_found", 400);
  }
  if (status !== "saved") throw new Error("save_kitchen_dish: bad answer");
  const dishId = text(out?.["id"], "id");
  // Solo se cambia el interruptor si el dueño lo mandó; un plato nuevo nace visible.
  let webChanged = id === null && input.showOnWeb !== false;
  if (input.showOnWeb !== undefined && (id !== null || !input.showOnWeb)) {
    await callRpc(fetchImpl, env, "set_kitchen_dish_web", {
      p_tenant: ctx.tenantId,
      p_dish: dishId,
      p_show: input.showOnWeb,
    });
    if (id !== null) webChanged = input.showOnWeb !== wasOnWeb;
  }
  return {
    status,
    id: dishId,
    updatedAt: text(out?.["updated_at"], "updated_at"),
    webChanged,
  };
}

/** Crea un plato con sus líneas (todo o nada). */
export function createDish(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: DishInput,
  fetchImpl: typeof fetch,
): Promise<DishSaveResult> {
  return saveDish(env, ctx, null, input, fetchImpl);
}

/** Edita un plato y reemplaza TODAS sus líneas por las enviadas. */
export function updateDish(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  input: DishInput,
  fetchImpl: typeof fetch,
): Promise<DishSaveResult> {
  return saveDish(env, ctx, id, input, fetchImpl);
}

/** Borra el plato; sus líneas se van con él (cascade). */
export async function deleteDish(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  fetchImpl: typeof fetch,
): Promise<{ status: "deleted" }> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_dishes", ctx, id)}&select=id`,
    { method: "DELETE", headers: RETURN_ROWS },
  );
  if ((await rows(res, "kitchen_dish_delete")).length === 0) {
    throw new ApiError("dish_not_found", 404);
  }
  return { status: "deleted" };
}

// ---------------------------------------------------------------- gastos

function toExpense(raw: unknown): Expense {
  const row = asRecord(raw);
  if (!row) throw new Error("kitchen: bad expense");
  const note = row["note"];
  return {
    id: text(row["id"], "id"),
    kind: text(row["kind"], "kind"),
    amountMinor: int(row["amount_minor"], "amount_minor"),
    spentOn: text(row["spent_on"], "spent_on"),
    note: typeof note === "string" ? note : null,
    updatedAt: text(row["updated_at"], "updated_at"),
  };
}

function expenseRow(input: ExpenseInput): Record<string, unknown> {
  return {
    kind: input.kind,
    amount_minor: input.amountMinor,
    spent_on: input.spentOn,
    note: input.note,
  };
}

/** `2026-12` → filtro del 1 de diciembre (incluido) al 1 de enero (excluido). */
function monthFilter(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const next =
    m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return `spent_on=gte.${month}-01&spent_on=lt.${next}-01`;
}

/** Gastos de un mes (`YYYY-MM`), del más reciente al más antiguo. */
export async function listExpenses(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  month: string,
  fetchImpl: typeof fetch,
): Promise<{ month: string; expenses: Expense[] }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_expenses", ctx)}&${monthFilter(month)}` +
      `&select=${EXP_SELECT}&order=spent_on.desc,created_at.desc&limit=${MONTH_LIMIT}`,
  );
  return {
    month,
    expenses: (await rows(res, "kitchen_expenses")).map(toExpense),
  };
}

/** Total del mes por tipo (luz, agua, gas, nominas, otros) y total general, en céntimos. */
export async function expenseSummary(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  month: string,
  fetchImpl: typeof fetch,
): Promise<ExpenseSummary> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_expenses", ctx)}&${monthFilter(month)}` +
      `&select=kind,amount_minor&limit=${MONTH_LIMIT}`,
  );
  const totals = Object.fromEntries(EXPENSE_KINDS.map((k) => [k, 0])) as Record<
    ExpenseKind,
    number
  >;
  let totalMinor = 0;
  for (const raw of await rows(res, "kitchen_expenses_summary")) {
    const row = asRecord(raw);
    const kind = row?.["kind"];
    const amount = int(row?.["amount_minor"], "amount_minor");
    if (!(EXPENSE_KINDS as readonly unknown[]).includes(kind)) {
      throw new Error("kitchen: bad kind");
    }
    totals[kind as ExpenseKind] += amount;
    totalMinor += amount;
  }
  return { month, totals, totalMinor };
}

export async function createExpense(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: ExpenseInput,
  fetchImpl: typeof fetch,
): Promise<Expense> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/kitchen_expenses?select=${EXP_SELECT}`,
    {
      method: "POST",
      headers: RETURN_ROWS,
      body: JSON.stringify({ tenant_id: ctx.tenantId, ...expenseRow(input) }),
    },
  );
  const [row] = await rows(res, "kitchen_expense_create");
  return toExpense(row);
}

export async function updateExpense(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  input: ExpenseInput,
  fetchImpl: typeof fetch,
): Promise<Expense> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_expenses", ctx, id)}&select=${EXP_SELECT}`,
    {
      method: "PATCH",
      headers: RETURN_ROWS,
      body: JSON.stringify({
        ...expenseRow(input),
        updated_at: new Date().toISOString(),
      }),
    },
  );
  const [row] = await rows(res, "kitchen_expense_update");
  if (row === undefined) throw new ApiError("expense_not_found", 404);
  return toExpense(row);
}

export async function deleteExpense(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  fetchImpl: typeof fetch,
): Promise<{ status: "deleted" }> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_expenses", ctx, id)}&select=id`,
    { method: "DELETE", headers: RETURN_ROWS },
  );
  if ((await rows(res, "kitchen_expense_delete")).length === 0) {
    throw new ApiError("expense_not_found", 404);
  }
  return { status: "deleted" };
}

// ---------------------------------------------------------------- semáforo

export type KitchenSettings = { monthlyDishesEstimate: number | null };
type DishVerdict = {
  id: string;
  name: string;
  salePriceMinor: number;
  verdict: Verdict;
};
export type Verdicts = {
  fixedCostsMinor: number;
  dishesPerMonth: number | null;
  /** Verdadero mientras el dueño no ha dicho cuántos platos vende al mes. */
  askEstimate: boolean;
  dishes: DishVerdict[];
};

function toSettings(raw: unknown): KitchenSettings {
  const row = asRecord(raw);
  const v = row?.["monthly_dishes_estimate"];
  return { monthlyDishesEstimate: typeof v === "number" ? v : null };
}

export async function getKitchenSettings(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<KitchenSettings> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_settings", ctx)}&select=monthly_dishes_estimate`,
  );
  const [row] = await rows(res, "kitchen_settings");
  return toSettings(row);
}

export async function saveKitchenSettings(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  monthlyDishesEstimate: number,
  fetchImpl: typeof fetch,
): Promise<KitchenSettings> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    "/rest/v1/kitchen_settings?on_conflict=tenant_id&select=monthly_dishes_estimate",
    {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({
        tenant_id: ctx.tenantId,
        monthly_dishes_estimate: monthlyDishesEstimate,
        updated_at: new Date().toISOString(),
      }),
    },
  );
  const [row] = await rows(res, "kitchen_settings_save");
  return toSettings(row);
}

/** `2026-01` → `2026-02`. */
function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

const SALES_PAGE = 1000;
const SALES_MAX_PAGES = 100;

/** Filas de ventas que cumplen un filtro, leídas por páginas para no cortar en 1000. */
async function salesRows(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  filter: string,
  select: string,
  fetchImpl: typeof fetch,
): Promise<Record<string, unknown>[]> {
  const all: Record<string, unknown>[] = [];
  for (let page = 0; page < SALES_MAX_PAGES; page++) {
    const res = await supabaseFetch(
      fetchImpl,
      env,
      `${table("kitchen_sales", ctx)}&${filter}&select=${select}` +
        `&order=sold_on.asc,created_at.asc,id.asc&limit=${SALES_PAGE}&offset=${page * SALES_PAGE}`,
    );
    const list = await rows(res, "kitchen_sales_list");
    for (const raw of list) {
      const row = asRecord(raw);
      if (!row) throw new Error("kitchen: bad sale");
      all.push(row);
    }
    if (list.length < SALES_PAGE) return all;
  }
  throw new Error("kitchen_sales_list: too many pages");
}

/** Raciones vendidas en un mes (`YYYY-MM`): suma de `qty`. */
async function dishesSoldInMonth(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  month: string,
  fetchImpl: typeof fetch,
): Promise<number> {
  const list = await salesRows(
    env,
    ctx,
    `sold_on=gte.${month}-01&sold_on=lt.${nextMonth(month)}-01`,
    "qty",
    fetchImpl,
  );
  return list.reduce((sum, row) => sum + int(row["qty"], "qty"), 0);
}

/** Raciones vendidas de cada plato un día (`YYYY-MM-DD`); los platos ya borrados no cuentan. */
export async function salesCountsOfDay(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  day: string,
  fetchImpl: typeof fetch,
): Promise<{ day: string; counts: Record<string, number> }> {
  const list = await salesRows(
    env,
    ctx,
    `sold_on=eq.${day}`,
    "dish_id,qty",
    fetchImpl,
  );
  const counts: Record<string, number> = {};
  for (const row of list) {
    const dish = row["dish_id"];
    if (typeof dish !== "string") continue;
    counts[dish] = (counts[dish] ?? 0) + int(row["qty"], "qty");
  }
  return { day, counts };
}

/** `2026-01` → `2025-12`. */
function previousMonth(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Coste de los ingredientes de un plato con aprovecho; sin precio cuenta 0. Redondeado a céntimos. */
function ingredientsCost(
  dish: Dish,
  byId: Map<string, { priceMinor: number | null; yieldPct: number }>,
): number {
  let total = 0;
  for (const line of dish.items) {
    const ing = byId.get(line.ingredientId);
    total += lineCostMinor(
      line.quantity,
      ing?.priceMinor ?? null,
      ing?.yieldPct ?? 100,
    );
  }
  return Math.round(total);
}

/** Primer ingrediente (por orden alfabético) del plato que no tiene precio. */
function firstMissingPrice(
  dish: Dish,
  byId: Map<string, { name: string; priceMinor: number | null }>,
): string | null {
  const names = dish.items
    .map((line) => byId.get(line.ingredientId))
    .filter((i) => i !== undefined && i.priceMinor === null)
    .map((i) => i!.name)
    .sort((a, b) => a.localeCompare(b, "es"));
  return names[0] ?? null;
}

/**
 * Semáforo de todos los platos (D1–D3 del plan). Gastos fijos = los de este mes o, si va vacío,
 * los del anterior. Platos al mes = las ventas del mes anterior si las hay; si no, la estimación del dueño (D3).
 */
export async function listVerdicts(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  now: number,
  fetchImpl: typeof fetch,
): Promise<Verdicts> {
  const month = dayInZone(now, requireTimezone(ctx)).slice(0, 7);
  const [settings, current, previous, ingredients, dishes, soldLastMonth] =
    await Promise.all([
      getKitchenSettings(env, ctx, fetchImpl),
      expenseSummary(env, ctx, month, fetchImpl),
      expenseSummary(env, ctx, previousMonth(month), fetchImpl),
      listIngredients(env, ctx, fetchImpl),
      listDishes(env, ctx, fetchImpl),
      dishesSoldInMonth(env, ctx, previousMonth(month), fetchImpl),
    ]);
  const fixedCostsMinor = pickFixedCosts(
    current.totalMinor,
    previous.totalMinor,
  );
  const dishesPerMonth = pickDishesPerMonth(
    soldLastMonth,
    settings.monthlyDishesEstimate,
  );
  const shareMinor = shareOfFixedCosts(fixedCostsMinor, dishesPerMonth);
  const byId = new Map(ingredients.ingredients.map((i) => [i.id, i]));
  return {
    fixedCostsMinor,
    dishesPerMonth,
    askEstimate: dishesPerMonth === null,
    dishes: dishes.dishes.map((d) => ({
      id: d.id,
      name: d.name,
      salePriceMinor: d.salePriceMinor,
      verdict: dishVerdict(
        d.salePriceMinor,
        ingredientsCost(d, byId),
        shareMinor,
        firstMissingPrice(d, byId),
      ),
    })),
  };
}

// ---------------------------------------------------------------- reservas

export type Reservation = {
  id: string;
  name: string;
  phone: string;
  day: string;
  time: string;
  people: number;
  status: string;
  note: string | null;
  source: string;
};

const RES_SELECT = "id,name,phone,day,time,people,status,note,source";

function toReservation(raw: unknown): Reservation {
  const row = asRecord(raw);
  if (!row) throw new Error("kitchen: bad reservation");
  const note = row["note"];
  return {
    id: text(row["id"], "id"),
    name: text(row["name"], "name"),
    phone: text(row["phone"], "phone"),
    day: text(row["day"], "day"),
    time: text(row["time"], "time"),
    people: int(row["people"], "people"),
    status: text(row["status"], "status"),
    note: typeof note === "string" ? note : null,
    source: text(row["source"], "source"),
  };
}

/** Reservas de un día (`YYYY-MM-DD`), por hora. */
export async function listReservations(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  day: string,
  fetchImpl: typeof fetch,
): Promise<{ day: string; reservations: Reservation[] }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_reservations", ctx)}&day=eq.${day}` +
      `&select=${RES_SELECT}&order=time.asc,created_at.asc&limit=${LIST_LIMIT}`,
  );
  return {
    day,
    reservations: (await rows(res, "kitchen_reservations")).map(toReservation),
  };
}

const MAX_RANGE_DAYS = 62;
const DAYS_PAGE = 1000;

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) / 86_400_000;
}

/** Días con reservas entre `from` y `to` (máx. 62 días), sin canceladas, y el «hoy» del negocio. */
export async function listReservationDays(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  from: string,
  to: string,
  now: number,
  fetchImpl: typeof fetch,
): Promise<{
  today: string;
  days: { day: string; reservations: number; people: number }[];
}> {
  const span = dayNumber(to) - dayNumber(from) + 1;
  if (span < 1 || span > MAX_RANGE_DAYS) throw new ApiError("invalid_day", 400);
  // PostgREST corta cada respuesta en 1000 filas: se pide por páginas hasta que una venga corta.
  const found: unknown[] = [];
  for (let offset = 0; ; offset += DAYS_PAGE) {
    const res = await supabaseFetch(
      fetchImpl,
      env,
      `${table("kitchen_reservations", ctx)}&day=gte.${from}&day=lte.${to}` +
        `&status=neq.cancelada&select=day,people,status&order=day.asc,id.asc` +
        `&limit=${DAYS_PAGE}&offset=${offset}`,
    );
    const page = await rows(res, "kitchen_reservations");
    found.push(...page);
    if (page.length < DAYS_PAGE) break;
  }
  const byDay = new Map<string, { reservations: number; people: number }>();
  for (const raw of found) {
    const row = asRecord(raw);
    if (!row) throw new Error("kitchen: bad reservation");
    if (row["status"] === "cancelada") continue;
    const day = text(row["day"], "day");
    const entry = byDay.get(day) ?? { reservations: 0, people: 0 };
    entry.reservations += 1;
    entry.people += int(row["people"], "people");
    byDay.set(day, entry);
  }
  return {
    today: dayInZone(now, requireTimezone(ctx)),
    days: [...byDay.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([day, v]) => ({ day, ...v })),
  };
}

/** Nombre de la reserva más reciente con ese teléfono (solo se comparan los dígitos). */
export async function findGuestName(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  phone: string,
  fetchImpl: typeof fetch,
): Promise<{ name: string | null }> {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return { name: null };
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_reservations", ctx)}&select=name,phone` +
      `&order=created_at.desc&limit=${LIST_LIMIT}`,
  );
  for (const raw of await rows(res, "kitchen_reservations")) {
    const row = asRecord(raw);
    if (!row) throw new Error("kitchen: bad reservation");
    const saved = text(row["phone"], "phone").replace(/\D/g, "");
    // Con o sin prefijo de país («+34 600…» y «600…») es el mismo teléfono.
    if (
      saved.length >= 6 &&
      (saved.endsWith(digits) || digits.endsWith(saved))
    ) {
      return { name: text(row["name"], "name") };
    }
  }
  return { name: null };
}

/** Crea (id null) o edita una reserva del panel. */
export async function saveReservation(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string | null,
  input: ReservationInput,
  fetchImpl: typeof fetch,
): Promise<{ id: string }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "save_kitchen_reservation", {
      p_tenant: ctx.tenantId,
      p_id: id,
      p_name: input.name,
      p_phone: input.phone,
      p_day: input.day,
      p_time: input.time,
      p_people: input.people,
      p_note: input.note,
      p_source: "panel",
    }),
  );
  const status = out?.["status"];
  if (status === "not_found") throw new ApiError("reservation_not_found", 404);
  if (status !== "saved")
    throw new Error("save_kitchen_reservation: bad answer");
  return { id: text(out?.["id"], "id") };
}

export async function setReservationStatus(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  status: ReservationStatus,
  fetchImpl: typeof fetch,
): Promise<{ id: string }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "set_kitchen_reservation_status", {
      p_tenant: ctx.tenantId,
      p_id: id,
      p_status: status,
    }),
  );
  if (out?.["status"] === "not_found") {
    throw new ApiError("reservation_not_found", 404);
  }
  if (out?.["status"] !== "saved") {
    throw new Error("set_kitchen_reservation_status: bad answer");
  }
  return { id: text(out?.["id"], "id") };
}

// ------------------------------------------------- compras, existencias y ventas

export type StockItem = {
  ingredientId: string;
  name: string;
  unit: string;
  tracked: boolean;
  onHand: number;
  minQuantity: number | null;
  toBuy: boolean;
};

/** «Compré»: el día es el de hoy en la zona del negocio. */
export async function recordPurchase(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: PurchaseInput,
  now: number,
  fetchImpl: typeof fetch,
): Promise<{ id: string }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "record_kitchen_purchase", {
      p_tenant: ctx.tenantId,
      p_ingredient: input.ingredientId,
      p_quantity: input.quantity,
      p_total_minor: input.totalMinor,
      p_day: dayInZone(now, requireTimezone(ctx)),
    }),
  );
  if (out?.["status"] === "not_found") {
    throw new ApiError("ingredient_not_found", 404);
  }
  if (out?.["status"] !== "saved") {
    throw new Error("record_kitchen_purchase: bad answer");
  }
  return { id: text(out["id"], "id") };
}

/** «Ya compré» de la lista: varias compras de golpe (todo o nada). */
export async function recordPurchasesBatch(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: PurchasesInput,
  now: number,
  fetchImpl: typeof fetch,
): Promise<{ ids: string[] }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "record_kitchen_purchases", {
      p_tenant: ctx.tenantId,
      p_items: input.items.map((i) => ({
        ingredient_id: i.ingredientId,
        quantity: i.quantity,
        total_minor: i.totalMinor,
      })),
      p_day: dayInZone(now, requireTimezone(ctx)),
    }),
  );
  if (out?.["status"] === "not_found") {
    throw new ApiError("ingredient_not_found", 404);
  }
  if (out?.["status"] !== "saved" || !Array.isArray(out["ids"])) {
    throw new Error("record_kitchen_purchases: bad answer");
  }
  return { ids: out["ids"].map((id) => text(id, "id")) };
}

/** «Contar lo que hay»: lo contado pasa a ser lo que queda (no toca precios ni «Compré»). */
export async function countStock(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: CountInput,
  now: number,
  fetchImpl: typeof fetch,
): Promise<{ status: "saved" }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "count_kitchen_stock", {
      p_tenant: ctx.tenantId,
      p_counts: input.counts.map((c) => ({
        ingredient_id: c.ingredientId,
        quantity: c.quantity,
      })),
      p_day: dayInZone(now, requireTimezone(ctx)),
    }),
  );
  if (out?.["status"] === "not_found") {
    throw new ApiError("ingredient_not_found", 404);
  }
  if (out?.["status"] !== "saved") {
    throw new Error("count_kitchen_stock: bad answer");
  }
  return { status: "saved" };
}

/**
 * Lo que hay de cada ingrediente. `toBuy` solo si lo llevan (hay compras anotadas) y queda
 * igual o menos que el mínimo del dueño, o no llega para una ración del plato que más lo usa.
 */
export async function listStock(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<{ items: StockItem[] }> {
  const [ingRes, stockRes, dishes] = await Promise.all([
    supabaseFetch(
      fetchImpl,
      env,
      `${table("kitchen_ingredients", ctx)}&select=id,name,unit,min_quantity,yield_pct` +
        `&order=name.asc&limit=${LIST_LIMIT}`,
    ),
    supabaseFetch(
      fetchImpl,
      env,
      `${table("kitchen_stock", ctx)}&select=ingredient_id,tracked,on_hand&limit=${LIST_LIMIT}`,
    ),
    listDishes(env, ctx, fetchImpl),
  ]);
  const stockById = new Map<string, { tracked: boolean; onHand: number }>();
  for (const raw of await rows(stockRes, "kitchen_stock")) {
    const row = asRecord(raw);
    stockById.set(text(row?.["ingredient_id"], "ingredient_id"), {
      tracked: row?.["tracked"] === true,
      onHand: num(row?.["on_hand"], "on_hand"),
    });
  }
  const biggestServing = new Map<string, number>();
  for (const dish of dishes.dishes) {
    for (const line of dish.items) {
      biggestServing.set(
        line.ingredientId,
        Math.max(biggestServing.get(line.ingredientId) ?? 0, line.quantity),
      );
    }
  }
  const items = (await rows(ingRes, "kitchen_ingredients_stock")).map(
    (raw): StockItem => {
      const row = asRecord(raw);
      const id = text(row?.["id"], "id");
      const stock = stockById.get(id) ?? { tracked: false, onHand: 0 };
      const min = row?.["min_quantity"];
      const minQuantity =
        min === null || min === undefined ? null : num(min, "min_quantity");
      const toBuy =
        stock.tracked &&
        (stock.onHand <= (minQuantity ?? 0) ||
          stock.onHand <
            grossQuantity(
              biggestServing.get(id) ?? 0,
              row?.["yield_pct"] === undefined
                ? 100
                : int(row["yield_pct"], "yield_pct"),
            ));
      return {
        ingredientId: id,
        name: text(row?.["name"], "name"),
        unit: text(row?.["unit"], "unit"),
        tracked: stock.tracked,
        onHand: stock.onHand,
        minQuantity,
        toBuy,
      };
    },
  );
  return { items };
}

/** «Avísame cuando queden…»: guarda o quita el mínimo de un ingrediente. */
export async function setIngredientMin(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  minQuantity: number | null,
  fetchImpl: typeof fetch,
): Promise<{ id: string }> {
  writable(ctx);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `${table("kitchen_ingredients", ctx, id)}&select=id`,
    {
      method: "PATCH",
      headers: RETURN_ROWS,
      body: JSON.stringify({ min_quantity: minQuantity }),
    },
  );
  const [row] = await rows(res, "kitchen_ingredient_min");
  if (row === undefined) throw new ApiError("ingredient_not_found", 404);
  return { id };
}

export type SaleResult = {
  saleId: string;
  shortage: { ingredient: string; missing: number }[];
};

/** «Vender»: un toque = una o más raciones; descuenta ingredientes y avisa de lo que faltó. */
export async function sellDish(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: SaleInput,
  now: number,
  fetchImpl: typeof fetch,
): Promise<SaleResult> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "sell_kitchen_dish", {
      p_tenant: ctx.tenantId,
      p_dish: input.dishId,
      p_qty: input.qty,
      p_source: "panel",
      p_order: null,
      p_day: dayInZone(now, requireTimezone(ctx)),
    }),
  );
  if (out?.["status"] === "not_found")
    throw new ApiError("dish_not_found", 404);
  if (out?.["status"] !== "sold" || !Array.isArray(out["shortage"])) {
    throw new Error("sell_kitchen_dish: bad answer");
  }
  return {
    saleId: text(out["sale_id"], "sale_id"),
    shortage: out["shortage"].map((raw) => {
      const row = asRecord(raw);
      return {
        ingredient: text(row?.["ingredient"], "ingredient"),
        missing: num(row?.["missing"], "missing"),
      };
    }),
  };
}

/** «Deshacer»: los ingredientes vuelven a su sitio y la venta desaparece. */
export async function undoSale(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  id: string,
  fetchImpl: typeof fetch,
): Promise<{ id: string }> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "undo_kitchen_sale", {
      p_tenant: ctx.tenantId,
      p_sale: id,
    }),
  );
  if (out?.["status"] === "not_found")
    throw new ApiError("sale_not_found", 404);
  if (out?.["status"] !== "undone")
    throw new Error("undo_kitchen_sale: bad answer");
  return { id };
}

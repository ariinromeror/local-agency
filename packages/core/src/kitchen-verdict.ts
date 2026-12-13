/**
 * Semáforo de platos: una sola cuenta para toda la cocina (D1–D3 del plan «mini horeca»).
 * Todo en céntimos enteros. Funciones puras: las usan owner-api y el panel.
 */

type Light = "verde" | "amarillo" | "rojo";

export type Verdict = {
  light: Light;
  ingredientsMinor: number;
  shareMinor: number;
  leavesMinor: number;
  suggestedMinor: number | null;
  /** Nombre del primer ingrediente del plato sin precio (el coste de ese cuenta 0). */
  missingPrice: string | null;
};

/** Parte de los gastos fijos que le toca a cada plato. Sin platos al mes, no se reparte nada. */
export function shareOfFixedCosts(
  fixedMinor: number,
  dishesPerMonth: number | null,
): number {
  if (dishesPerMonth === null || dishesPerMonth <= 0) return 0;
  return Math.ceil(fixedMinor / dishesPerMonth);
}

/** Verde: deja el 20 % del precio o más. Amarillo: menos (incluye 0). Rojo: pierde dinero. */
export function dishVerdict(
  salePriceMinor: number,
  ingredientsMinor: number,
  shareMinor: number,
  missingPrice: string | null = null,
): Verdict {
  const totalCost = ingredientsMinor + shareMinor;
  const leavesMinor = salePriceMinor - totalCost;
  let light: Light;
  if (leavesMinor < 0) light = "rojo";
  else if (salePriceMinor === 0 || leavesMinor * 5 < salePriceMinor)
    light = "amarillo";
  else light = "verde";
  // Falta un precio: la cuenta no es fiable, nunca verde ni precio sugerido.
  if (missingPrice !== null) light = "amarillo";
  // Precio que deja un 30 %: costeTotal / 0.7, hacia arriba al múltiplo de 50 céntimos.
  const suggestedMinor =
    light === "verde" || totalCost === 0 || missingPrice !== null
      ? null
      : Math.ceil((totalCost * 10) / 7 / 50) * 50;
  return {
    light,
    ingredientsMinor,
    shareMinor,
    leavesMinor,
    suggestedMinor,
    missingPrice,
  };
}

/** Gastos fijos del reparto: los del mes actual; si va vacío, los del mes anterior. */
export function pickFixedCosts(
  currentMonthMinor: number,
  previousMonthMinor: number,
): number {
  return currentMonthMinor > 0 ? currentMonthMinor : previousMonthMinor;
}

/** Platos al mes: ventas reales del mes anterior si las hay; si no, la estimación del dueño. */
export function pickDishesPerMonth(
  previousMonthSales: number,
  estimate: number | null,
): number | null {
  return previousMonthSales > 0 ? previousMonthSales : estimate;
}

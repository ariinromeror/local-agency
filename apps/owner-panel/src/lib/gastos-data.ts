import { ownerFetch } from "./api";
import type { ExpenseKind } from "./gastos-calc";

export type Expense = {
  id: string;
  kind: ExpenseKind;
  amountMinor: number;
  spentOn: string;
  note: string | null;
};
export type ExpenseBody = Pick<
  Expense,
  "kind" | "amountMinor" | "spentOn" | "note"
>;
export type ExpenseSummary = {
  month: string;
  totals: Record<ExpenseKind, number>;
  totalMinor: number;
};

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const q = (month: string): string => `?month=${encodeURIComponent(month)}`;

export const fetchExpenses = (
  month: string,
): Promise<{ month: string; expenses: Expense[] }> =>
  ownerFetch(`/kitchen/expenses${q(month)}`);
export const fetchSummary = (month: string): Promise<ExpenseSummary> =>
  ownerFetch(`/kitchen/expenses/summary${q(month)}`);
export const createExpense = (b: ExpenseBody): Promise<Expense> =>
  ownerFetch("/kitchen/expenses", send("POST", b));
export const updateExpense = (id: string, b: ExpenseBody): Promise<Expense> =>
  ownerFetch(`/kitchen/expenses/${encodeURIComponent(id)}`, send("PUT", b));
export const deleteExpense = (id: string): Promise<{ status: "deleted" }> =>
  ownerFetch(`/kitchen/expenses/${encodeURIComponent(id)}`, send("DELETE"));

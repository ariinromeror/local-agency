import { ownerFetch } from "./api";
import type { ConfirmResult, OrdersPage } from "./orders-types";

/** Pedidos con los filtros de `ordersQuery` (hasta 50 y si hay más). */
export function fetchOrders(query: string): Promise<OrdersPage> {
  return ownerFetch<OrdersPage>(`/orders?${query}`);
}

export function confirmOrder(
  code: string,
  force: boolean,
): Promise<ConfirmResult> {
  return ownerFetch<ConfirmResult>(
    `/orders/${encodeURIComponent(code)}/confirm`,
    {
      method: "POST",
      body: JSON.stringify(force ? { force: true } : {}),
    },
  );
}

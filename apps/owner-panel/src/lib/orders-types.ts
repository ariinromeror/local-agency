/** Copia de los tipos de `apps/owner-api/src/orders.ts`: una app no importa otra. */
export type OwnerOrderLine = {
  sku: string;
  name: string;
  qty: number;
  options: Record<string, string>;
  unitPriceMinor: number;
};

export type OwnerOrder = {
  code: string;
  status: "new" | "confirmed";
  createdAt: string;
  confirmedAt: string | null;
  buyerName: string;
  buyerPhone: string;
  fulfillment: "pickup" | "delivery";
  deliveryAddress: string | null;
  totalMinor: number;
  lines: OwnerOrderLine[];
};

/** Respuesta de `GET /orders`: hasta 50 pedidos y si había más. */
export type OrdersPage = { orders: OwnerOrder[]; more: boolean };

export type ShortItem = {
  sku: string;
  name: string;
  qty: number;
  stock: number;
  /** La talla, solo en un producto con cantidad por talla ("" si el pedido no la trae). */
  option?: string;
};

export type ConfirmResult = {
  status: "confirmed" | "already_confirmed" | "short";
  short: ShortItem[];
};

import { describe, expect, it, vi } from "vitest";
import type { OrderInput, OrderLine } from "./order.js";
import type { SupabaseEnv } from "./supabase-rest.js";
import { OrderStoreError, logOrderEvent, saveOrder } from "./orders-store.js";

const TENANT = "e0000000-0000-4000-8000-000000000001";
const KEY = "service-role-key-abcdefghijklmnopqrstuvwxyz";

const env: SupabaseEnv = {
  SUPABASE_URL: "https://proj.supabase.co/",
  SUPABASE_SERVICE_ROLE_KEY: KEY,
};

const order: OrderInput = {
  channel: "telegram_ops",
  code: "PED-ABCD1234",
  buyerName: "Ana Pérez",
  buyerPhone: "593991234567",
  fulfillmentMethod: "delivery",
  deliveryAddress: "Calle 5 y Av. 10",
  items: [{ sku: "PAN-01", qty: 2, options: { tamano: "grande" } }],
};

const lines: OrderLine[] = [
  {
    sku: "PAN-01",
    name: null,
    qty: 2,
    options: { tamano: "grande" },
    unitPriceMinor: 350,
  },
];

function fetchReturning(body: string, status = 200) {
  return vi.fn(async () => new Response(body, { status }));
}

describe("saveOrder", () => {
  it("calls the create_order RPC with the service key and the mapped order", async () => {
    const f = fetchReturning('"inserted"');
    await saveOrder(env, TENANT, order, 700, lines, f as never);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/rest/v1/rpc/create_order");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers["apikey"]).toBe(KEY);
    expect(headers["authorization"]).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init.body))).toEqual({
      p_tenant_id: TENANT,
      p_order_code: "PED-ABCD1234",
      p_customer_wa_id: "593991234567",
      p_buyer_name: "Ana Pérez",
      p_fulfillment_method: "delivery",
      p_delivery_address: "Calle 5 y Av. 10",
      p_subtotal_minor: 700,
      p_source: "web",
      p_items: [
        {
          sku: "PAN-01",
          qty: 2,
          unit_price_minor: 350,
          options: { tamano: "grande" },
        },
      ],
    });
  });

  it("sends the catalog name of each line, and omits the key when there is none", async () => {
    const f = fetchReturning('"inserted"');
    await saveOrder(
      env,
      TENANT,
      order,
      1050,
      [
        { ...lines[0]!, name: "Vestido" },
        { ...lines[0]!, sku: "TOR-02", name: null },
      ],
      f as never,
    );
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    const items = JSON.parse(String(init.body)).p_items as Record<
      string,
      unknown
    >[];
    expect(items[0]).toHaveProperty("name", "Vestido");
    expect(items[1]).not.toHaveProperty("name");
  });

  it("sends a null delivery address for pickup", async () => {
    const f = fetchReturning('"inserted"');
    await saveOrder(
      env,
      TENANT,
      { ...order, fulfillmentMethod: "pickup", deliveryAddress: null },
      700,
      lines,
      f as never,
    );
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body)).p_delivery_address).toBeNull();
  });

  it("returns inserted:true for 'inserted' and inserted:false for 'duplicate'", async () => {
    expect(
      await saveOrder(
        env,
        TENANT,
        order,
        700,
        lines,
        fetchReturning('"inserted"') as never,
      ),
    ).toEqual({ inserted: true });
    expect(
      await saveOrder(
        env,
        TENANT,
        order,
        700,
        lines,
        fetchReturning('"duplicate"') as never,
      ),
    ).toEqual({ inserted: false });
  });

  it.each([
    ["SUPABASE_URL", { ...env, SUPABASE_URL: "" }],
    ["SUPABASE_SERVICE_ROLE_KEY", { ...env, SUPABASE_SERVICE_ROLE_KEY: "" }],
    [
      "SUPABASE_URL not https",
      { ...env, SUPABASE_URL: "http://proj.supabase.co" },
    ],
  ])(
    "fails closed without calling Supabase when %s is wrong",
    async (_n, badEnv) => {
      const f = fetchReturning('"inserted"');
      const err = await saveOrder(
        badEnv,
        TENANT,
        order,
        700,
        lines,
        f as never,
      ).catch((e) => e);
      expect(err).toBeInstanceOf(OrderStoreError);
      expect((err as OrderStoreError).code).toBe("store_unavailable");
      expect(f).not.toHaveBeenCalled();
    },
  );

  it("fails closed when the tenant id is not a UUID", async () => {
    const f = fetchReturning('"inserted"');
    const err = await saveOrder(
      env,
      "horno",
      order,
      700,
      lines,
      f as never,
    ).catch((e) => e);
    expect((err as OrderStoreError).code).toBe("store_unavailable");
    expect(f).not.toHaveBeenCalled();
  });

  it("the tenant comes from the parameter, not from the environment", async () => {
    const f = fetchReturning('"inserted"');
    const other = "0c2f0b6e-7d5b-4f4e-8a55-111111111111";
    await saveOrder(
      { ...env, TENANT_ID: TENANT } as never,
      other,
      order,
      700,
      lines,
      f as never,
    );
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body)).p_tenant_id).toBe(other);
  });

  it("maps a network failure to store_unavailable", async () => {
    const f = vi.fn(async () => {
      throw new Error("network down");
    });
    const err = await saveOrder(
      env,
      TENANT,
      order,
      700,
      lines,
      f as never,
    ).catch((e) => e);
    expect((err as OrderStoreError).code).toBe("store_unavailable");
  });

  it("maps 'tenant not enabled' to tenant_disabled", async () => {
    const f = fetchReturning(
      JSON.stringify({ message: "create_order: tenant not enabled" }),
      400,
    );
    const err = await saveOrder(
      env,
      TENANT,
      order,
      700,
      lines,
      f as never,
    ).catch((e) => e);
    expect((err as OrderStoreError).code).toBe("tenant_disabled");
  });

  it("maps any other database error to store_unavailable and never leaks the key", async () => {
    const f = fetchReturning(`boom ${KEY}`, 500);
    const err = (await saveOrder(
      env,
      TENANT,
      order,
      700,
      lines,
      f as never,
    ).catch((e) => e)) as OrderStoreError;
    expect(err.code).toBe("store_unavailable");
    expect(err.message).not.toContain(KEY);
  });

  it("treats an unexpected response body as store_unavailable", async () => {
    const err = await saveOrder(
      env,
      TENANT,
      order,
      700,
      lines,
      fetchReturning('"maybe"') as never,
    ).catch((e) => e);
    expect((err as OrderStoreError).code).toBe("store_unavailable");
  });
});

describe("logOrderEvent", () => {
  it("inserts into error_log with the tenant and a PII-free detail", async () => {
    const f = fetchReturning("", 201);
    await logOrderEvent(
      env,
      TENANT,
      "order_notify_failed",
      { order_code: "PED-ABCD1234", reason: "telegram_send_failed:500" },
      f as never,
    );
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://proj.supabase.co/rest/v1/error_log");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      tenant_id: TENANT,
      actor: "order-worker",
      action: "order_notify_failed",
      detail: {
        order_code: "PED-ABCD1234",
        reason: "telegram_send_failed:500",
      },
    });
  });

  it("the error_log tenant comes from the parameter", async () => {
    const f = fetchReturning("", 201);
    const other = "0c2f0b6e-7d5b-4f4e-8a55-111111111111";
    await logOrderEvent(env, other, "x", {}, f as never);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(JSON.parse(String(init.body)).tenant_id).toBe(other);
  });

  it("never throws, even when Supabase is down or not configured", async () => {
    const down = vi.fn(async () => {
      throw new Error("network down");
    });
    await expect(
      logOrderEvent(env, TENANT, "x", {}, down as never),
    ).resolves.toBeUndefined();
    await expect(
      logOrderEvent({}, TENANT, "x", {}, down as never),
    ).resolves.toBeUndefined();
    expect(down).toHaveBeenCalledTimes(1); // the unconfigured call never reached fetch
  });
});

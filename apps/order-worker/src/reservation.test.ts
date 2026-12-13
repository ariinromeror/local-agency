import { describe, expect, it } from "vitest";
import { saveWebReservation } from "./reservation.js";

const env = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
};
const T = "11111111-1111-4111-8111-111111111111";
const FIELDS = {
  name: "Ana",
  phone: "+593991234567",
  day: "2026-12-20",
  time: "21:00",
  people: 4,
  note: null,
};

function fake(template: string | null) {
  const calls: { url: string; body: unknown }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({
      url: String(url),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    if (String(url).includes("/rest/v1/tenants")) {
      return Response.json(
        template === null ? [] : [{ branding: { template_id: template } }],
      );
    }
    return Response.json({ status: "saved", id: "r1" });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("saveWebReservation", () => {
  it("un restaurante guarda la reserva como «web»", async () => {
    const { fetchImpl, calls } = fake("restaurante");
    expect(await saveWebReservation(env, T, FIELDS, fetchImpl)).toBe("saved");
    const rpc = calls.find((c) => c.url.includes("save_kitchen_reservation"));
    expect(rpc!.body).toEqual({
      p_tenant: T,
      p_id: null,
      p_name: "Ana",
      p_phone: "+593991234567",
      p_day: "2026-12-20",
      p_time: "21:00",
      p_people: 4,
      p_note: null,
      p_source: "web",
    });
  });

  it("otro rubro no guarda nada", async () => {
    const { fetchImpl, calls } = fake("boutique");
    expect(await saveWebReservation(env, T, FIELDS, fetchImpl)).toBe(
      "not_restaurant",
    );
    expect(calls.some((c) => c.url.includes("save_kitchen_reservation"))).toBe(
      false,
    );
  });

  it("negocio que no existe: not_restaurant", async () => {
    const { fetchImpl } = fake(null);
    expect(await saveWebReservation(env, T, FIELDS, fetchImpl)).toBe(
      "not_restaurant",
    );
  });

  it("sin configuración lanza", async () => {
    await expect(saveWebReservation({}, T, FIELDS, fetch)).rejects.toThrow();
  });
});

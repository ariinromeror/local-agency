import type { ReservationFields } from "@local-saas-engine/core/reservation-input";
import {
  supabaseConfig,
  supabaseHeaders,
  type SupabaseEnv,
} from "./supabase-rest.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Guarda una reserva hecha desde la web de un restaurante (queda «pendiente» en el panel).
 * Solo los negocios del rubro Restaurante la aceptan; cualquier fallo lanza (la web avisa y
 * el cliente puede reintentar).
 */
export async function saveWebReservation(
  env: SupabaseEnv,
  tenantId: string,
  fields: ReservationFields,
  fetchImpl: typeof fetch = fetch,
): Promise<"saved" | "not_restaurant"> {
  const cfg = supabaseConfig(env);
  if (!cfg || !UUID_RE.test(tenantId)) {
    throw new Error("reservation store not configured");
  }
  const tenantRes = await fetchImpl(
    `${cfg.base}/rest/v1/tenants?id=eq.${tenantId}&select=branding`,
    { headers: supabaseHeaders(cfg) },
  );
  if (!tenantRes.ok) {
    throw new Error(`reservation tenant lookup failed (${tenantRes.status})`);
  }
  const rows: unknown = await tenantRes.json();
  const branding =
    Array.isArray(rows) && rows[0] && typeof rows[0] === "object"
      ? (rows[0] as Record<string, unknown>)["branding"]
      : null;
  const template =
    branding && typeof branding === "object"
      ? (branding as Record<string, unknown>)["template_id"]
      : null;
  if (template !== "restaurante") return "not_restaurant";

  const res = await fetchImpl(
    `${cfg.base}/rest/v1/rpc/save_kitchen_reservation`,
    {
      method: "POST",
      headers: supabaseHeaders(cfg),
      body: JSON.stringify({
        p_tenant: tenantId,
        p_id: null,
        p_name: fields.name,
        p_phone: fields.phone,
        p_day: fields.day,
        p_time: fields.time,
        p_people: fields.people,
        p_note: fields.note,
        p_source: "web",
      }),
    },
  );
  if (!res.ok) throw new Error(`reservation save failed (${res.status})`);
  const out: unknown = await res.json();
  if (
    !out ||
    typeof out !== "object" ||
    (out as Record<string, unknown>)["status"] !== "saved"
  ) {
    throw new Error("reservation save: bad answer");
  }
  return "saved";
}

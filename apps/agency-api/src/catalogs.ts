import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";

export type CountryRow = {
  code: string;
  currency: string;
  timezone: string;
  language: string;
};

export type PlanRow = {
  id: string;
  name: string;
  days: number;
};

export async function listCountries(env: AgencyApiEnv): Promise<CountryRow[]> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/countries?active=eq.true&select=code,currency,timezone,language&order=code.asc",
    { method: "GET" },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `countries failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  return (await res.json()) as CountryRow[];
}

export async function listPlans(env: AgencyApiEnv): Promise<PlanRow[]> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/subscription_plans?active=eq.true&select=id,name,days&order=days.asc",
    { method: "GET" },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`plans failed (${res.status}): ${detail.slice(0, 200)}`);
  }
  return (await res.json()) as PlanRow[];
}

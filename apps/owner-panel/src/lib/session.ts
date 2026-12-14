import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { clearReadCache } from "./cache-clear";

let client: SupabaseClient | null = null;

/**
 * Un solo cliente de Supabase para todo el panel. La sesión la guarda y la renueva supabase-js:
 * el panel no guarda ni copia el token en ningún otro sitio.
 */
export function getSupabase(): SupabaseClient {
  if (client) return client;
  const url = import.meta.env.PUBLIC_SUPABASE_URL;
  const key = import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key)
    throw new Error("Faltan las variables públicas de Supabase");
  client = createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  });
  return client;
}

/** El token de la sesión actual, o null si no hay sesión. */
export async function getAccessToken(): Promise<string | null> {
  const { data } = await getSupabase().auth.getSession();
  return data.session?.access_token ?? null;
}

/** Pantallas que exigen sesión: sin ella, a /entrar. */
export async function requireSession(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    clearReadCache(); // sesión caducada: no dejar datos del negocio en el móvil
    location.replace("/entrar");
    // La página ya se está yendo; esta promesa no debe resolverse con nada.
    return new Promise<string>(() => {});
  }
  return token;
}

export async function signOut(): Promise<void> {
  // Lo guardado es de este negocio: no debe verlo la cuenta siguiente.
  clearReadCache();
  await getSupabase().auth.signOut({ scope: "local" });
}

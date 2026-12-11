/** Variables públicas que el panel necesita en el build (se quedan escritas en el JS del navegador). */
export const REQUIRED_PUBLIC_ENV = [
  "PUBLIC_SUPABASE_URL",
  "PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "PUBLIC_OWNER_API_URL",
];

/** Nombres de las variables que faltan o están vacías. */
export function missingPublicEnv(env) {
  return REQUIRED_PUBLIC_ENV.filter((name) => !env[name]?.trim());
}

/** Lanza un error claro si falta alguna: un build sin ellas sale «bien» pero el panel no funciona. */
export function assertPublicEnv(env) {
  const missing = missingPublicEnv(env);
  if (missing.length > 0) {
    throw new Error(
      `Faltan variables públicas para construir el panel: ${missing.join(", ")}. ` +
        "Ponlas en apps/owner-panel/.env (copia .env.example) o en el entorno del build.",
    );
  }
}

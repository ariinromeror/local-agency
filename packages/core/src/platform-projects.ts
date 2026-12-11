/**
 * Proyectos de Cloudflare Pages de la plataforma (panel del dueño, CRM, landing y web de la
 * agencia). Ninguna tienda puede usar uno de estos nombres como su dirección: el workflow de
 * publicar desplegaría la tienda encima del panel o del CRM (auditoría 2026-11-19).
 * La misma lista está en `.github/workflows/publish-store.yml` y `unpublish-store.yml`
 * (la vigila una prueba) y en `ops/lib/pages-project.mjs`.
 */
export const PLATFORM_PROJECTS: readonly string[] = [
  "panel-negocios",
  "crm-agencia",
  "mimbri-web",
  "agency-landing",
  "vista-previa-tiendas",
];

export function isPlatformProject(project: string): boolean {
  return PLATFORM_PROJECTS.includes(project);
}

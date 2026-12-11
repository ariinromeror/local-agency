/**
 * Dominios de servicio de la agencia (no son tiendas): el panel del dueño y la web pública.
 * Lista cerrada: así el script nunca puede apuntar un dominio a un proyecto que no toca.
 */
const SERVICE_DOMAINS = {
  "panel-negocios": ["panel.mimbri.com"],
  "mimbri-web": ["www.mimbri.com", "mimbri.com"],
};

/** Proyecto de Pages → sus dominios. Lanza si el proyecto no es de servicio. */
export function serviceDomainFor(project) {
  if (!Object.hasOwn(SERVICE_DOMAINS, project)) {
    throw new Error("Proyecto sin dominio de servicio");
  }
  return { project, domains: [...SERVICE_DOMAINS[project]] };
}

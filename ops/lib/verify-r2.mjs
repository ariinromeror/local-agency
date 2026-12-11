/**
 * Comprobación de R2 (paso 35): el dominio público sirve el archivo de prueba con caché
 * inmutable y el CORS del bucket deja subir (PUT) a los tres orígenes de la plataforma.
 * Devuelve la lista de problemas (vacía = todo bien). Nunca recibe ni imprime llaves.
 */
const MEDIA_PROBE_URL = "https://media.mimbri.com/_probe/prueba.txt";
const R2_BUCKET = "mimbri-media";
const R2_ORIGINS = [
  "https://crm-agencia.pages.dev",
  "https://panel.mimbri.com",
  "https://panel-negocios.pages.dev",
];

export async function checkR2({ accountId, fetch: doFetch = fetch }) {
  if (!accountId) return ["Falta R2_ACCOUNT_ID en el entorno"];
  const problems = [];

  try {
    const res = await doFetch(MEDIA_PROBE_URL);
    if (res.status !== 200) {
      problems.push(
        `media.mimbri.com/_probe/prueba.txt devolvió ${res.status}`,
      );
    } else if (
      !(res.headers.get("cache-control") ?? "").includes("immutable")
    ) {
      problems.push("media.mimbri.com no manda cache-control con immutable");
    }
  } catch {
    problems.push("No se pudo llegar a media.mimbri.com");
  }

  const r2Url = `https://${accountId}.r2.cloudflarestorage.com/${R2_BUCKET}/_probe/prueba.txt`;
  for (const origin of R2_ORIGINS) {
    try {
      const res = await doFetch(r2Url, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "PUT",
          "Access-Control-Request-Headers": "content-type,cache-control",
        },
      });
      if (res.headers.get("access-control-allow-origin") !== origin) {
        problems.push(`El CORS de R2 no deja subir desde ${origin}`);
      }
    } catch {
      problems.push(`No se pudo comprobar el CORS de R2 para ${origin}`);
    }
  }
  return problems;
}

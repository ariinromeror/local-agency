import { OwnerApiError, ownerFetch } from "./api";
import { CACHE_PREFIX as PREFIX, currentExitCount } from "./cache-clear";
import { getSupabase } from "./session";

/**
 * Lecturas guardadas en el móvil: la pantalla se pinta al momento con lo último que se vio
 * y se renueva sola cuando llega lo nuevo. Se guarda por cuenta (id de usuario) y se borra al salir.
 */

export type CacheDeps = {
  storage: Storage | null;
  /** Id del usuario de la sesión local (sin ir a la red); null si no hay. */
  getUserId: () => Promise<string | null>;
  fetchJson: <T>(path: string) => Promise<T>;
};

function defaultDeps(): CacheDeps {
  return {
    storage: typeof localStorage === "undefined" ? null : localStorage,
    getUserId: async () => {
      const { data } = await getSupabase().auth.getSession();
      return data.session?.user.id ?? null;
    },
    fetchJson: (path) => ownerFetch(path),
  };
}

function readStored<T>(storage: Storage | null, key: string): T | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw === null ? undefined : (JSON.parse(raw) as T);
  } catch {
    return undefined;
  }
}

/**
 * Pide `path`. Si hay algo guardado de esta cuenta, llama primero a `onData(guardado, false)`;
 * luego a `onData(nuevo, true)`. Sin red y con algo guardado, no lanza; sin guardado, lanza el error.
 */
export async function cachedGet<T>(
  path: string,
  onData: (data: T, fresh: boolean) => void,
  deps: CacheDeps = defaultDeps(),
  /** `ignoreStored`: la pantalla ya muestra datos; no se vuelve a enseñar lo guardado (puede estar viejo). */
  opts: { ignoreStored?: boolean } = {},
): Promise<void> {
  const exitAtStart = currentExitCount();
  const userId = await deps.getUserId();
  const key = userId ? `${PREFIX}${userId}:${path}` : null;
  const stored =
    key && !opts.ignoreStored ? readStored<T>(deps.storage, key) : undefined;
  if (stored !== undefined) onData(stored, false);
  try {
    const fresh = await deps.fetchJson<T>(path);
    // Se salió de la cuenta mientras llegaba: no guardar ni pintar nada.
    if (currentExitCount() !== exitAtStart) return;
    if (key && deps.storage) {
      try {
        deps.storage.setItem(key, JSON.stringify(fresh));
      } catch {
        // Sin sitio en el móvil: se muestra igual, solo no se guarda.
      }
    }
    onData(fresh, true);
  } catch (err) {
    const offline = err instanceof OwnerApiError && err.code === "offline";
    if (stored !== undefined && offline) return;
    throw err;
  }
}

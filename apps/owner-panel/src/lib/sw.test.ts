import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type Handler = (event: Record<string, unknown>) => void;

const SW_SOURCE = readFileSync(
  new URL("../../public/sw.js", import.meta.url),
  "utf8",
);

/** Carga `public/sw.js` contra un `self` falso y devuelve sus manejadores y espías. */
function loadSw(
  opts: {
    shown?: number;
    /** iPhone: `getNotifications()` puede devolver lista vacía aunque el aviso se acabe de mostrar. */
    emptyList?: boolean;
    badge?: boolean;
    /** Cachés que ya existen (nombre → direcciones guardadas). */
    existingCaches?: Record<string, string[]>;
    /** Respuesta de la red por dirección; sin entrada = la red falla. */
    network?: Record<
      string,
      { ok?: boolean; redirected?: boolean; body?: string }
    >;
    windows?: {
      url: string;
      navigate: () => Promise<unknown>;
      focus: () => Promise<unknown>;
    }[];
  } = {},
) {
  const handlers: Record<string, Handler> = {};
  const notifications: { close: () => void }[] = [];
  const showNotification = vi.fn(async () => {
    notifications.push({ close: () => {} });
  });
  const setAppBadge = vi.fn(async () => {});
  const clearAppBadge = vi.fn(async () => {});
  const openWindow = vi.fn(async () => {});
  const matchAll = vi.fn(async () => opts.windows ?? []);
  for (let i = 0; i < (opts.shown ?? 0); i++) {
    notifications.push({ close: () => {} });
  }
  const stores = new Map<string, Map<string, unknown>>();
  for (const [name, urls] of Object.entries(opts.existingCaches ?? {})) {
    stores.set(name, new Map(urls.map((u) => [u, { body: "viejo:" + u }])));
  }
  const cacheApi = {
    open: async (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const m = stores.get(name)!;
      return {
        match: async (r: { url: string }) => m.get(r.url),
        put: async (r: { url: string }, res: unknown) => {
          m.set(r.url, res);
        },
        keys: async () => [...m.keys()].map((url) => ({ url })),
        delete: async (r: { url: string }) => m.delete(r.url),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const fetchCalls: string[] = [];
  const fetchFn = async (r: { url: string }) => {
    fetchCalls.push(r.url);
    const n = opts.network?.[r.url];
    if (!n) throw new Error("sin red");
    const res = {
      ok: n.ok ?? true,
      redirected: n.redirected ?? false,
      body: n.body ?? "nuevo:" + r.url,
      clone() {
        return { ...res };
      },
    };
    return res;
  };
  const self = {
    addEventListener: (type: string, fn: Handler) => {
      handlers[type] = fn;
    },
    registration: {
      showNotification,
      getNotifications: async () => (opts.emptyList ? [] : notifications),
    },
    clients: { openWindow, matchAll, claim: async () => {} },
    skipWaiting: vi.fn(),
    location: { origin: "https://panel.example" },
    caches: cacheApi,
    fetch: fetchFn,
    navigator: opts.badge === false ? {} : { setAppBadge, clearAppBadge },
  };
  vm.runInNewContext(SW_SOURCE, { self, Promise, JSON, URL, Date, Object });
  return {
    stores,
    fetchCalls,
    handlers,
    showNotification,
    setAppBadge,
    clearAppBadge,
    openWindow,
    matchAll,
    notifications,
    self,
  };
}

async function fire(
  handler: Handler | undefined,
  event: Record<string, unknown>,
) {
  const waits: Promise<unknown>[] = [];
  handler!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
}

const pushData = (value: unknown) => ({ json: () => value });

describe("sw.js", () => {
  it("push muestra el aviso del pedido con su etiqueta y su dirección", async () => {
    const sw = loadSw();
    await fire(sw.handlers["push"], {
      data: pushData({
        title: "Nuevo pedido PED-ABCD1234",
        body: "Horno del Barrio",
        url: "/pedidos#PED-ABCD1234",
        code: "PED-ABCD1234",
      }),
    });
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    const [title, options] = sw.showNotification.mock.calls[0] as unknown as [
      string,
      { body: string; tag: string; data: { url: string } },
    ];
    expect(title).toBe("Nuevo pedido PED-ABCD1234");
    expect(options.body).toBe("Horno del Barrio");
    expect(options.tag).toBe("pedido-PED-ABCD1234");
    expect(options.data.url).toBe("/pedidos#PED-ABCD1234");
  });

  it("el número del ícono es la cantidad de avisos que siguen sin abrir", async () => {
    const sw = loadSw({ shown: 2 });
    await fire(sw.handlers["push"], {
      data: pushData({
        title: "t",
        body: "b",
        url: "/pedidos",
        code: "PED-AAAA1111",
      }),
    });
    expect(sw.setAppBadge).toHaveBeenCalledWith(3);
  });

  it("el número sale del conteo que trae el aviso aunque getNotifications devuelva []", async () => {
    const sw = loadSw({ emptyList: true });
    await fire(sw.handlers["push"], {
      data: pushData({
        title: "t",
        body: "b",
        url: "/pedidos",
        code: "PED-AAAA1111",
        count: 4,
      }),
    });
    expect(sw.setAppBadge).toHaveBeenCalledWith(4);
    expect(sw.clearAppBadge).not.toHaveBeenCalled();
  });

  it("si el aviso no trae conteo y getNotifications viene vacía, no borra el número", async () => {
    const sw = loadSw({ emptyList: true });
    await fire(sw.handlers["push"], {
      data: pushData({ title: "t", body: "b", url: "/pedidos", code: "x" }),
    });
    expect(sw.clearAppBadge).not.toHaveBeenCalled();
  });

  it("un conteo raro (negativo, decimal, texto) se ignora", async () => {
    for (const count of [-1, 2.5, "3", null, 0]) {
      const sw = loadSw({ shown: 2 });
      await fire(sw.handlers["push"], {
        data: pushData({
          title: "t",
          body: "b",
          url: "/pedidos",
          code: "x",
          count,
        }),
      });
      expect(sw.setAppBadge).toHaveBeenCalledWith(3);
    }
  });

  it("un dato que no es JSON igual muestra un aviso (iPhone retira el permiso si no)", async () => {
    const sw = loadSw();
    await fire(sw.handlers["push"], {
      data: {
        json: () => {
          throw new Error("no es json");
        },
      },
    });
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect((sw.showNotification.mock.calls[0] as unknown[])[0]).toBe(
      "Nuevo pedido",
    );
  });

  it("un push sin datos igual muestra un aviso", async () => {
    const sw = loadSw();
    await fire(sw.handlers["push"], { data: null });
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
  });

  it("una dirección ajena o rara se cambia por /pedidos", async () => {
    const sw = loadSw();
    await fire(sw.handlers["push"], {
      data: pushData({
        title: "t",
        body: "b",
        url: "https://evil.example/",
        code: "x",
      }),
    });
    const options = (
      sw.showNotification.mock.calls[0] as unknown as [
        string,
        { data: { url: string } },
      ]
    )[1];
    expect(options.data.url).toBe("/pedidos");
    const sw2 = loadSw();
    await fire(sw2.handlers["push"], {
      data: pushData({
        title: "t",
        body: "b",
        url: "//evil.example/",
        code: "x",
      }),
    });
    expect(
      (
        sw2.showNotification.mock.calls[0] as unknown as [
          string,
          { data: { url: string } },
        ]
      )[1].data.url,
    ).toBe("/pedidos");
  });

  it("sin setAppBadge (otros navegadores) no rompe", async () => {
    const sw = loadSw({ badge: false });
    await expect(
      fire(sw.handlers["push"], {
        data: pushData({ title: "t", body: "b", url: "/pedidos", code: "x" }),
      }),
    ).resolves.toBeUndefined();
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
  });

  it("al tocar el aviso: lo cierra y abre el panel en su dirección", async () => {
    const sw = loadSw();
    const close = vi.fn();
    await fire(sw.handlers["notificationclick"], {
      notification: { close, data: { url: "/pedidos#PED-ABCD1234" } },
    });
    expect(close).toHaveBeenCalled();
    expect(sw.openWindow).toHaveBeenCalledWith("/pedidos#PED-ABCD1234");
  });

  it("si el panel ya está abierto, lo lleva a la dirección y lo enfoca", async () => {
    const win = {
      url: "https://panel.example/ventas",
      navigate: vi.fn(async () => win),
      focus: vi.fn(async () => win),
    };
    const sw = loadSw({ windows: [win] });
    await fire(sw.handlers["notificationclick"], {
      notification: { close: () => {}, data: { url: "/pedidos#PED-ABCD1234" } },
    });
    expect(win.navigate).toHaveBeenCalledWith(
      "https://panel.example/pedidos#PED-ABCD1234",
    );
    expect(win.focus).toHaveBeenCalled();
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it("instala y se activa sin esperar", async () => {
    const sw = loadSw();
    sw.handlers["install"]!({});
    expect(sw.self.skipWaiting).toHaveBeenCalled();
    await fire(sw.handlers["activate"], {});
  });

  describe("páginas guardadas", () => {
    const ORIGIN = "https://panel.example";
    type Resp = { body: string };

    /** Lanza un `fetch` y devuelve lo que contestó el service worker (o `undefined` si no lo tomó). */
    async function ask(
      sw: ReturnType<typeof loadSw>,
      url: string,
      init: { mode?: string; method?: string } = {},
    ): Promise<{ handled: boolean; res?: Resp }> {
      let answer: Promise<Resp> | undefined;
      const waits: Promise<unknown>[] = [];
      sw.handlers["fetch"]!({
        request: {
          url,
          method: init.method ?? "GET",
          mode: init.mode ?? "no-cors",
        },
        respondWith: (p: Promise<Resp>) => {
          answer = p;
        },
        waitUntil: (p: Promise<unknown>) => waits.push(p),
      });
      const res = answer ? await answer : undefined;
      await Promise.all(waits);
      return { handled: answer !== undefined, res };
    }

    it("/_astro/* se sirve de la caché si está (sin ir a la red)", async () => {
      const url = ORIGIN + "/_astro/app.abc123.js";
      const sw = loadSw({ existingCaches: { "panel-pages-v1": [url] } });
      const { res } = await ask(sw, url);
      expect(res?.body).toBe("viejo:" + url);
      expect(sw.fetchCalls).toEqual([]);
    });

    it("/_astro/* que no está se pide a la red y se guarda", async () => {
      const url = ORIGIN + "/_astro/app.abc123.js";
      const sw = loadSw({ network: { [url]: {} } });
      const { res } = await ask(sw, url);
      expect(res?.body).toBe("nuevo:" + url);
      expect(sw.stores.get("panel-pages-v1")?.has(url)).toBe(true);
    });

    it("los archivos /_astro/ de versiones viejas no se acumulan: pasado el tope, salen los más antiguos", async () => {
      const old = Array.from(
        { length: 150 },
        (_, i) => `${ORIGIN}/_astro/viejo${i}.js`,
      );
      const page = ORIGIN + "/platos";
      const fresh = ORIGIN + "/_astro/nuevo.js";
      const sw = loadSw({
        existingCaches: { "panel-pages-v1": [page, ...old] },
        network: { [fresh]: {} },
      });
      await ask(sw, fresh);
      const kept = [...sw.stores.get("panel-pages-v1")!.keys()];
      expect(kept.filter((u) => u.includes("/_astro/"))).toHaveLength(150);
      expect(kept).toContain(fresh);
      expect(kept).not.toContain(old[0]);
      expect(kept).toContain(old[1]);
      expect(kept).toContain(page);
    });

    it("una página del panel se sirve de la caché y se renueva por detrás", async () => {
      const url = ORIGIN + "/platos";
      const sw = loadSw({
        existingCaches: { "panel-pages-v1": [url] },
        network: { [url]: { body: "fresco" } },
      });
      const { res } = await ask(sw, url, { mode: "navigate" });
      expect(res?.body).toBe("viejo:" + url);
      expect(sw.fetchCalls).toEqual([url]);
      expect((sw.stores.get("panel-pages-v1")?.get(url) as Resp).body).toBe(
        "fresco",
      );
    });

    it("una página que no está guardada viene de la red y se guarda; sin red, falla como siempre", async () => {
      const url = ORIGIN + "/gastos";
      const sw = loadSw({ network: { [url]: {} } });
      const { res } = await ask(sw, url, { mode: "navigate" });
      expect(res?.body).toBe("nuevo:" + url);
      expect(sw.stores.get("panel-pages-v1")?.has(url)).toBe(true);
      const off = loadSw();
      await expect(
        ask(off, ORIGIN + "/hoy", { mode: "navigate" }),
      ).rejects.toThrow();
    });

    it("no guarda respuestas con error ni con reenvío", async () => {
      const a = ORIGIN + "/malo";
      const b = ORIGIN + "/reenvio";
      const sw = loadSw({
        network: { [a]: { ok: false }, [b]: { redirected: true } },
      });
      await ask(sw, a, { mode: "navigate" });
      await ask(sw, b, { mode: "navigate" });
      expect(sw.stores.get("panel-pages-v1")?.size ?? 0).toBe(0);
    });

    it("nunca toca peticiones a otro origen (owner-api, supabase) ni que no sean GET", async () => {
      const sw = loadSw({ network: {} });
      for (const url of [
        "https://owner-api.example.workers.dev/me",
        "https://abc.supabase.co/auth/v1/token",
        "https://abc.supabase.co/_astro/x.js",
      ]) {
        expect((await ask(sw, url, { mode: "navigate" })).handled).toBe(false);
      }
      expect(
        (
          await ask(sw, ORIGIN + "/platos", {
            method: "POST",
            mode: "navigate",
          })
        ).handled,
      ).toBe(false);
      // lo que no es página ni /_astro/ del panel tampoco (p. ej. un dato suelto)
      expect((await ask(sw, ORIGIN + "/api/x")).handled).toBe(false);
      expect(sw.stores.size).toBe(0);
    });

    it("al activar una versión nueva borra las cachés de otra versión", async () => {
      const sw = loadSw({
        existingCaches: {
          "panel-pages-v0": ["https://panel.example/x"],
          "panel-pages-v1": ["https://panel.example/y"],
        },
      });
      await fire(sw.handlers["activate"], {});
      expect([...sw.stores.keys()]).toEqual(["panel-pages-v1"]);
    });
  });
});

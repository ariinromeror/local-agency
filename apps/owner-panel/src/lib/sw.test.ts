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
    navigator: opts.badge === false ? {} : { setAppBadge, clearAppBadge },
  };
  vm.runInNewContext(SW_SOURCE, { self, Promise, JSON, URL, Date });
  return {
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

  it("no maneja fetch (no hay caché ni modo sin conexión)", () => {
    expect(loadSw().handlers["fetch"]).toBeUndefined();
  });
});

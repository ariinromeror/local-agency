import { describe, expect, it, vi } from "vitest";
import {
  disableAlerts,
  enableAlerts,
  platformOf,
  registerServiceWorker,
  urlBase64ToBytes,
  type AlertsEnv,
} from "./push-client";

describe("registerServiceWorker", () => {
  it("registra /sw.js con el alcance del panel", async () => {
    const registration = { scope: "/" } as ServiceWorkerRegistration;
    const register = vi.fn(async () => registration);
    const got = await registerServiceWorker({ serviceWorker: { register } });
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
    expect(got).toBe(registration);
  });

  it("un navegador sin service workers da null y no lanza", async () => {
    expect(await registerServiceWorker({})).toBeNull();
  });

  it("si el registro falla, da null y no rompe la pantalla", async () => {
    const register = vi.fn(async () => {
      throw new Error("bloqueado");
    });
    expect(
      await registerServiceWorker({ serviceWorker: { register } }),
    ).toBeNull();
  });
});

describe("platformOf", () => {
  it.each([
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15",
      "ios",
    ],
    ["Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X)", "ios"],
    [
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/124.0 Mobile Safari/537.36",
      "android",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0 Safari/537.36",
      "escritorio",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64) Chrome/124.0 Safari/537.36",
      "escritorio",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
      "escritorio",
    ],
    ["", "otra"],
    ["curl/8.0", "otra"],
  ])("%s → %s", (ua, expected) => {
    expect(platformOf(ua)).toBe(expected);
  });
});

describe("urlBase64ToBytes", () => {
  it("convierte base64url (con - y _) en bytes", () => {
    expect([...urlBase64ToBytes("-_8")]).toEqual([251, 255]);
    expect([...urlBase64ToBytes("AQID")]).toEqual([1, 2, 3]);
  });
});

function alertsEnv(over: Partial<AlertsEnv> = {}) {
  const subscription = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    toJSON: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: "P", auth: "A" },
    }),
    unsubscribe: vi.fn(async () => true),
  };
  const subscribe = vi.fn(async (_options: unknown) => subscription);
  const getSubscription = vi.fn(
    async () => subscription as typeof subscription | null,
  );
  const fetchApi = vi.fn(async (path: string, _init?: RequestInit) =>
    path === "/push/config" ? { publicKey: "AQID" } : { ok: true },
  );
  const env: AlertsEnv = {
    fetchApi: fetchApi as unknown as AlertsEnv["fetchApi"],
    requestPermission: vi.fn(async () => "granted" as NotificationPermission),
    getRegistration: vi.fn(async () => ({
      pushManager: { subscribe, getSubscription },
    })) as unknown as AlertsEnv["getRegistration"],
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)",
    ...over,
  };
  return { env, fetchApi, subscribe, getSubscription, subscription };
}

describe("enableAlerts", () => {
  it("pide permiso, pide la clave, se suscribe y guarda el aparato", async () => {
    const { env, fetchApi, subscribe } = alertsEnv();
    await enableAlerts(env);
    expect(fetchApi.mock.calls[0]![0]).toBe("/push/config");
    const opts = subscribe.mock.calls[0]![0] as {
      userVisibleOnly: boolean;
      applicationServerKey: Uint8Array;
    };
    expect(opts.userVisibleOnly).toBe(true);
    expect([...opts.applicationServerKey]).toEqual([1, 2, 3]);
    const [path, init] = fetchApi.mock.calls[1]!;
    expect(path).toBe("/push/subscribe");
    expect(init!.method).toBe("POST");
    expect(JSON.parse(String(init!.body))).toEqual({
      subscription: {
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: "P", auth: "A" },
      },
      platform: "ios",
    });
  });

  it("si el permiso no se da, no se suscribe ni llama al servidor", async () => {
    const { env, fetchApi, subscribe } = alertsEnv({
      requestPermission: vi.fn(async () => "denied" as NotificationPermission),
    });
    await enableAlerts(env);
    expect(subscribe).not.toHaveBeenCalled();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("si el servidor no tiene la clave (503), el error sube para mostrarlo", async () => {
    const { env } = alertsEnv({
      fetchApi: vi.fn(async () => {
        throw new Error("push_unavailable");
      }) as unknown as AlertsEnv["fetchApi"],
    });
    await expect(enableAlerts(env)).rejects.toThrow("push_unavailable");
  });
});

describe("disableAlerts", () => {
  it("da de baja en el servidor y en el aparato", async () => {
    const { env, fetchApi, subscription } = alertsEnv();
    await disableAlerts(env);
    const [path, init] = fetchApi.mock.calls[0]!;
    expect(path).toBe("/push/subscribe");
    expect(init!.method).toBe("DELETE");
    expect(JSON.parse(String(init!.body))).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    });
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });

  it("sin suscripción no llama al servidor", async () => {
    const { env, fetchApi, getSubscription } = alertsEnv();
    getSubscription.mockResolvedValueOnce(null);
    await disableAlerts(env);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("si el servidor falla, igual se da de baja en el aparato y no lanza", async () => {
    const { env, subscription } = alertsEnv({
      fetchApi: vi.fn(async () => {
        throw new Error("offline");
      }) as unknown as AlertsEnv["fetchApi"],
    });
    await expect(disableAlerts(env)).resolves.toBeUndefined();
    expect(subscription.unsubscribe).toHaveBeenCalled();
  });

  it("sin service worker registrado no lanza", async () => {
    const { env } = alertsEnv({
      getRegistration: vi.fn(
        async () => null,
      ) as unknown as AlertsEnv["getRegistration"],
    });
    await expect(disableAlerts(env)).resolves.toBeUndefined();
  });
});

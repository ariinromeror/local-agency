import { describe, expect, it } from "vitest";
import {
  iosSoundHelp,
  PUSH_COPY,
  pushButtons,
  pushHelpFor,
  pushView,
  type PushView,
  type PushViewInput,
} from "./push-state";

const base: PushViewInput = {
  ios: false,
  standalone: false,
  soportaPush: true,
  permiso: "default",
  suscrito: false,
  puedeInstalar: false,
  configurado: true,
};
const view = (over: Partial<PushViewInput>) => pushView({ ...base, ...over });

describe("pushView", () => {
  it("iPhone sin instalar: pasos de instalación", () => {
    expect(view({ ios: true, standalone: false })).toBe("instalar-iphone");
  });

  it("iPhone sin instalar gana a «sin soporte» (Safari sin instalar no trae push)", () => {
    expect(view({ ios: true, soportaPush: false })).toBe("instalar-iphone");
  });

  it("navegador sin push: sin soporte", () => {
    expect(view({ soportaPush: false })).toBe("sin-soporte");
  });

  it("avisos sin configurar en el servidor: no disponible", () => {
    expect(view({ configurado: false })).toBe("no-disponible");
  });

  it("permiso denegado: cómo reactivarlo, aunque haya una suscripción vieja", () => {
    expect(view({ permiso: "denied" })).toBe("denegado");
    expect(view({ permiso: "denied", suscrito: true })).toBe("denegado");
  });

  it("permiso dado y suscrito: activo", () => {
    expect(view({ permiso: "granted", suscrito: true })).toBe("activo");
  });

  it("permiso dado pero sin suscripción: hay que activar de nuevo", () => {
    expect(view({ permiso: "granted", suscrito: false })).toBe("activar");
  });

  it("Android sin instalar y con instalación disponible: instalar", () => {
    expect(view({ puedeInstalar: true })).toBe("instalar-android");
  });

  it("instalada (aunque el navegador ofrezca instalar) se puede activar", () => {
    expect(view({ standalone: true, puedeInstalar: true })).toBe("activar");
  });

  it("sin instalar y sin oferta de instalar (Chrome de escritorio): activar", () => {
    expect(view({})).toBe("activar");
  });

  it("iPhone instalado: activar", () => {
    expect(view({ ios: true, standalone: true })).toBe("activar");
  });

  it("ya activo en Android sin instalar no vuelve a pedir instalar", () => {
    expect(
      view({ permiso: "granted", suscrito: true, puedeInstalar: true }),
    ).toBe("activo");
  });
});

const ALL_VIEWS: PushView[] = [
  "instalar-iphone",
  "instalar-android",
  "activar",
  "activo",
  "denegado",
  "sin-soporte",
  "no-disponible",
];

describe("PUSH_COPY", () => {
  it("cada vista tiene su texto en español", () => {
    for (const v of ALL_VIEWS) {
      expect(PUSH_COPY[v].text.length).toBeGreaterThan(20);
    }
  });

  it("iPhone sin instalar trae los 4 pasos y pide iOS 16.4", () => {
    const copy = PUSH_COPY["instalar-iphone"];
    expect(copy.steps).toHaveLength(4);
    expect(copy.steps?.[1]).toContain("Añadir a pantalla de inicio");
    expect(copy.text).toContain("16.4");
  });

  it("denegado explica cómo reactivarlos", () => {
    expect(PUSH_COPY["denegado"].text).toContain("Ajustes");
  });
});

describe("pushButtons", () => {
  it("qué botones se ven en cada vista", () => {
    expect(pushButtons("activar")).toEqual(["activar"]);
    expect(pushButtons("instalar-android")).toEqual(["instalar", "activar"]);
    expect(pushButtons("activo")).toEqual(["probar", "desactivar"]);
    expect(pushButtons("instalar-iphone")).toEqual([]);
    expect(pushButtons("denegado")).toEqual([]);
    expect(pushButtons("sin-soporte")).toEqual([]);
    expect(pushButtons("no-disponible")).toEqual([]);
  });
});

describe("iosSoundHelp", () => {
  it("explica vistas previas, ajustes de Mi panel y que el tono lo pone iOS", () => {
    expect(iosSoundHelp()).toEqual([
      "Si el aviso no suena o sale sin detalle:",
      "1. Ajustes → Notificaciones → Mi panel.",
      "2. Activa Sonidos, Pantalla bloqueada y Banners.",
      "3. Quita Concentración o deja pasar a Mi panel.",
      "Para ver el pedido con el teléfono bloqueado: Ajustes → Notificaciones → Mostrar vistas previas → Siempre.",
      "El tono lo pone iOS: una web instalada no puede usar otro.",
    ]);
  });

  it("pushHelpFor la da solo en iPhone con avisos activos", () => {
    expect(pushHelpFor({ ios: true, granted: true })).toEqual(iosSoundHelp());
    expect(pushHelpFor({ ios: false, granted: true })).toEqual([]);
    expect(pushHelpFor({ ios: true, granted: false })).toEqual([]);
  });
});

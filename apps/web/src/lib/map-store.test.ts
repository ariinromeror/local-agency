import { describe, expect, it } from "vitest";
import { mapStore } from "./map-store.js";

describe("mapStore", () => {
  it("returns the default store when config is null", () => {
    expect(mapStore(null)).toEqual({
      name: "Negocio",
      tagline: "Catálogo actualizado.",
      hours: [{ day: "Horario", hours: "Consultar" }],
      addressLine: "",
    });
  });

  it("maps nombre_negocio, mensaje_bienvenida, horarios, direccion", () => {
    const store = mapStore({
      nombre_negocio: "Horno del Barrio",
      mensaje_bienvenida: "Pan fresco todos los días",
      horarios: "Lunes a viernes - 07:00 a 19:00",
      direccion: "Calle 1 #23",
    });
    expect(store.name).toBe("Horno del Barrio");
    expect(store.tagline).toBe("Pan fresco todos los días");
    expect(store.hours).toEqual([
      { day: "Lunes a viernes", hours: "07:00 a 19:00" },
    ]);
    expect(store.addressLine).toBe("Calle 1 #23");
  });

  it("includes mapsUrl only when it is a valid https URL", () => {
    const withMaps = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
      maps_url: "https://maps.google.com/?q=1",
    });
    expect(withMaps.mapsUrl).toBe("https://maps.google.com/?q=1");

    const withoutMaps = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
      maps_url: "http://not-https.example",
    });
    expect(withoutMaps.mapsUrl).toBeUndefined();
  });

  it("sets closedToday true only for recognized truthy flags", () => {
    expect(
      mapStore({
        nombre_negocio: "N",
        mensaje_bienvenida: "M",
        horarios: "H",
        direccion: "D",
        closed_today: "si",
      }).closedToday,
    ).toBe(true);
    expect(
      mapStore({
        nombre_negocio: "N",
        mensaje_bienvenida: "M",
        horarios: "H",
        direccion: "D",
        closed_today: "no",
      }).closedToday,
    ).toBeUndefined();
  });

  it("maps whatsapp from Config when present", () => {
    const store = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
      whatsapp: "593991234567",
    });
    expect(store.whatsapp).toBe("593991234567");
  });

  it("leaves whatsapp undefined when Config does not set it", () => {
    const store = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
    });
    expect(store.whatsapp).toBeUndefined();
  });

  it("maps texto_pago to textoPago when present", () => {
    const store = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
      texto_pago: "Efectivo o transferencia previa",
    });
    expect(store.textoPago).toBe("Efectivo o transferencia previa");
  });

  it("leaves textoPago undefined when Config does not set it", () => {
    const store = mapStore({
      nombre_negocio: "N",
      mensaje_bienvenida: "M",
      horarios: "H",
      direccion: "D",
    });
    expect(store.textoPago).toBeUndefined();
  });

  it("usa la portada propia solo si es una URL https", () => {
    const url = "https://x.supabase.co/storage/v1/object/public/p/p.webp";
    expect(mapStore({ nombre_negocio: "A", portada_url: url }).coverPhoto).toBe(
      url,
    );
  });

  it("ignora la portada vacía o que no sea https", () => {
    expect(
      mapStore({ nombre_negocio: "A", portada_url: "javascript:alert(1)" })
        .coverPhoto,
    ).toBeUndefined();
    expect(
      mapStore({ nombre_negocio: "A", portada_url: "" }).coverPhoto,
    ).toBeUndefined();
    expect(mapStore({ nombre_negocio: "A" }).coverPhoto).toBeUndefined();
  });
});

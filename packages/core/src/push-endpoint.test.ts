import { describe, expect, it } from "vitest";
import { isPushEndpoint } from "./push-endpoint.js";

describe("isPushEndpoint", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://updates.push.services.mozilla.com/wpush/v2/abc",
    "https://web.push.apple.com/abc",
    "https://api.push.apple.com/3/device/abc",
    "https://wns2-par02p.notify.windows.com/w/?token=abc",
  ])("acepta el servicio de push %s", (url) => {
    expect(isPushEndpoint(url)).toBe(true);
  });

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc",
    "https://evil.example/",
    "https://fcm.googleapis.com.evil.example/x",
    "https://evil.example/fcm.googleapis.com",
    "https://user@fcm.googleapis.com@evil.example/",
    "https://fcm.googleapis.com@evil.example/x",
    "https://169.254.169.254/",
    "https://localhost/x",
    "https://fcm.googleapis.com:8443/x",
    "https://notpush.apple.com/x",
    "",
    "no es una dirección",
  ])("rechaza %s", (url) => {
    expect(isPushEndpoint(url)).toBe(false);
  });

  it("rechaza lo que no es texto", () => {
    expect(isPushEndpoint(42)).toBe(false);
    expect(isPushEndpoint(null)).toBe(false);
    expect(isPushEndpoint(undefined)).toBe(false);
    expect(isPushEndpoint({})).toBe(false);
  });

  it("rechaza más de 2048 caracteres", () => {
    const url = "https://fcm.googleapis.com/" + "x".repeat(2048);
    expect(isPushEndpoint(url)).toBe(false);
    const ok = "https://fcm.googleapis.com/" + "x".repeat(2000);
    expect(isPushEndpoint(ok)).toBe(true);
  });
});

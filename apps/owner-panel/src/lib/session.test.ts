import { beforeEach, describe, expect, it, vi } from "vitest";

const signOutMock = vi.fn(async () => ({ error: null }));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { signOut: signOutMock } }),
}));

describe("signOut", () => {
  beforeEach(() => {
    signOutMock.mockClear();
    vi.stubEnv("PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("PUBLIC_SUPABASE_PUBLISHABLE_KEY", "pk");
  });

  it("borra la sesión de este navegador aunque no haya red", async () => {
    const { signOut } = await import("./session");
    await signOut();
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
  });
});

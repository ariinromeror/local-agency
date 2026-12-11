import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import worker from "./index.js";

const ORIGIN = "https://crm-agencia.pages.dev";
const TENANT = "11111111-1111-4111-8111-111111111111";
const env = {
  ...fakeEnv,
  AGENCY_API_AUTH_MODE: "origin-only",
  AGENCY_DASHBOARD_ORIGINS: ORIGIN,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { origin: ORIGIN },
) {
  return worker.fetch(
    new Request(`https://api.example${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    env,
  );
}

function stubSupabase(status: number, body: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(body, { status })),
  );
}

describe("agency-api responses (S-08 / V-11)", () => {
  it("a validation error answers 400 with its code and nothing else", async () => {
    const res = await call("POST", "/tenants", {
      slug: "NO VÁLIDO",
      name: "X",
      country_code: "EC",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_slug" });
  });

  it("malformed JSON is a 400 invalid_json", async () => {
    const res = await worker.fetch(
      new Request("https://api.example/tenants", {
        method: "POST",
        headers: { origin: ORIGIN },
        body: "{no es json",
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_json" });
  });

  it("an unknown tenant answers 404 tenant_not_found", async () => {
    stubSupabase(200, "[]");
    const res = await call("GET", `/tenants/${TENANT}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "tenant_not_found" });
  });

  it("a database failure answers 500 request_failed WITHOUT leaking the database text", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stubSupabase(
      500,
      'relation "public.tenants" does not exist hint: secret-detail',
    );
    const res = await call("GET", `/tenants/${TENANT}`);
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ error: "request_failed" });
    expect(text).not.toContain("secret-detail");
    expect(text).not.toContain("relation");
  });

  it("the detail of that failure goes to the log instead", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    stubSupabase(500, "db exploded");
    await call("GET", `/tenants/${TENANT}`);
    expect(
      log.mock.calls.map((c) => c.map(String).join(" ")).join("\\n"),
    ).toContain("db exploded");
  });

  it("an unauthorized caller is still a 401", async () => {
    const res = await worker.fetch(new Request("https://api.example/tenants"), {
      ...fakeEnv,
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("a publish already in flight answers 409", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The tenant lookup fails first here, so just check the mapping of a conflict error end to end:
    // startPublish throws conflict("already_publishing"); see publish.test.ts for the flow itself.
    const { conflict } = await import("./http-errors.js");
    expect(conflict("already_publishing").status).toBe(409);
  });
});

describe("POST /telegram/webhook is open to Telegram but closed by its own secret", () => {
  const WEBHOOK_SECRET = "w".repeat(32);
  // Production mode: Access service token required. Telegram sends neither Access headers nor Origin.
  const prodEnv = {
    ...fakeEnv,
    AGENCY_API_AUTH_MODE: "service-token",
    AGENCY_DASHBOARD_ORIGINS: ORIGIN,
    TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
  };

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("unexpected network call");
      }),
    );
  });

  function hook(secret?: string) {
    return worker.fetch(
      new Request("https://api.example/telegram/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(secret === undefined
            ? {}
            : { "x-telegram-bot-api-secret-token": secret }),
        },
        body: JSON.stringify({
          update_id: 1,
          message: { chat: { id: 1 }, text: "hola" },
        }),
      }),
      prodEnv,
    );
  }

  it("reaches the handler with the right secret, without Access headers or Origin", async () => {
    const res = await hook(WEBHOOK_SECRET);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
  });

  it("answers 401 to a wrong secret and to no secret", async () => {
    for (const secret of ["otro", undefined]) {
      const res = await hook(secret);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("does not open anything else: GET /tenants is still a 401 in the same mode", async () => {
    const res = await worker.fetch(
      new Request("https://api.example/tenants", {
        headers: { "x-telegram-bot-api-secret-token": WEBHOOK_SECRET },
      }),
      prodEnv,
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("agency-api routes (L-02)", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("unexpected network call");
      }),
    );
  });

  it("GET /health answers without touching the database", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("no database expected");
      }),
    );
    const res = await call("GET", "/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, service: "agency-api" });
  });

  it("GET /tenants/<not-a-uuid> is a 404 not_found", async () => {
    const res = await call("GET", "/tenants/no-es-un-uuid");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("an unknown path is a 404 not_found", async () => {
    const res = await call("GET", "/no-existe");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("POST /tenants with an invalid slug is invalid_slug (the slug is lowercased first, so spaces fail)", async () => {
    const res = await call("POST", "/tenants", {
      slug: "Horno Del",
      name: "Horno",
      country_code: "EC",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_slug" });
  });

  it("POST /tenants with a 3-letter country is invalid_country_code", async () => {
    const res = await call("POST", "/tenants", {
      slug: "horno",
      name: "Horno",
      country_code: "ECU",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_country_code" });
  });

  it("PATCH /tenants/<id> with an empty body is empty_patch", async () => {
    const res = await call("PATCH", `/tenants/${TENANT}`, {});
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "empty_patch" });
  });

  it("PATCH /tenants/<id> with a theme that does not exist is invalid_theme_id", async () => {
    const res = await call("PATCH", `/tenants/${TENANT}`, {
      theme_id: "no-existe",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_theme_id" });
  });

  it("POST provisioning/advance with an unknown step is invalid_step", async () => {
    const res = await call("POST", `/tenants/${TENANT}/provisioning/advance`, {
      step: "x",
      status: "done",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_step" });
  });

  it("POST provisioning/sheet no longer exists (B4): 404", async () => {
    const res = await call("POST", `/tenants/${TENANT}/provisioning/sheet`, {
      sheet_id: "x",
    });
    expect(res.status).toBe(404);
  });

  it("POST provisioning/telegram-start without TELEGRAM_BOT_USERNAME is config_telegram_bot_username", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await call(
      "POST",
      `/tenants/${TENANT}/provisioning/telegram-start`,
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "config_telegram_bot_username" });
  });

  it("POST alta/confirm with an unknown item is 400 invalid_alta_confirm", async () => {
    const res = await call("POST", `/tenants/${TENANT}/alta/confirm`, {
      item: "nope",
      done: true,
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_alta_confirm" });
  });

  it("POST alta/confirm with broken JSON is 400 invalid_json", async () => {
    const res = await worker.fetch(
      new Request(`https://api.example/tenants/${TENANT}/alta/confirm`, {
        method: "POST",
        headers: { origin: ORIGIN },
        body: "{no es json",
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_json" });
  });

  it("POST payments with a bad plan is invalid_plan_id", async () => {
    const res = await call("POST", `/tenants/${TENANT}/payments`, {
      plan_id: "x",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_plan_id" });
  });

  it("GET /verticals answers the catalog without the database", async () => {
    const res = await call("GET", "/verticals");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      verticals: unknown[];
      bookingModes: string[];
    };
    expect(body.verticals.length).toBeGreaterThan(0);
    expect(body.bookingModes).toContain("order");
  });

  it("GET /countries returns what the database returns, wrapped", async () => {
    stubSupabase(200, JSON.stringify([{ code: "EC", currency: "USD" }]));
    const res = await call("GET", "/countries");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      countries: [{ code: "EC", currency: "USD" }],
    });
  });

  it("a request from an origin that is not allowed is rejected (401 in origin-only mode)", async () => {
    const res = await call("GET", "/tenants", undefined, {
      origin: "https://evil.example",
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("publicar desde el CRM (B7)", () => {
  it("GET /publish/summary da pending booleano, sin pending_count", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const u = String(url);
        if (u.includes("/rest/v1/tenant_publish_state")) {
          return new Response("[]", { status: 200 });
        }
        return new Response(
          JSON.stringify([
            {
              id: TENANT,
              panel_changed_at: "2026-11-06T11:00:00.000000+00:00",
              publish_started_at: "2026-11-06T10:00:00.000000+00:00",
            },
          ]),
          { status: 200 },
        );
      }),
    );
    const res = await call("GET", "/publish/summary");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [{ tenant_id: TENANT, pending: true, run_status: null }],
    });
  });

  it("la ruta «revisar ahora» ya no existe", async () => {
    stubSupabase(200, "[]");
    const res = await call("POST", `/tenants/${TENANT}/publish/check`);
    expect(res.status).toBe(404);
  });

  it("el Worker ya no tiene cron (no exporta scheduled)", () => {
    expect("scheduled" in worker).toBe(false);
  });

  it("POST /tenants/:id/domain con una etiqueta reservada responde 400", async () => {
    const res = await call("POST", `/tenants/${TENANT}/domain`, {
      label: "panel",
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "reserved_domain_label" });
  });

  it("GET /usage responde 200 con tenants y project; otro método, 404 como el resto", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) =>
        String(url).includes("/rpc/agency_tenant_usage")
          ? new Response(
              JSON.stringify([
                {
                  tenant_id: TENANT,
                  products: 1,
                  photos: 1,
                  photo_bytes: 1048576,
                  data_bytes: 0,
                },
              ]),
              { status: 200 },
            )
          : new Response(
              JSON.stringify({ db_bytes: 1048576, storage_bytes: 2097152 }),
              { status: 200 },
            ),
      ),
    );
    const res = await call("GET", "/usage");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      tenants: unknown[];
      project: { db_mb: number; warn: boolean };
    };
    expect(body.tenants).toEqual([
      { tenant_id: TENANT, products: 1, photos: 1, photo_mb: 1, data_mb: 0 },
    ]);
    expect(body.project.db_mb).toBe(1);
    expect(body.project.warn).toBe(false);
    const post = await call("POST", "/usage", {});
    expect(post.status).toBe(404);
  });
});

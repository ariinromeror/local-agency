import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import { ApiError } from "./http-errors.js";
import {
  newLinkCode,
  startTelegramLink,
  telegramLinks,
} from "./telegram-link.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const BOT = "mi_bot_de_avisos";
const CODE = "c".repeat(24);
const EXPIRES_AT = "2026-11-16T10:00:00.000Z";
const env = { ...fakeEnv, TELEGRAM_BOT_USERNAME: BOT };

type Call = {
  method: string;
  target: string; // path + query, without the host
  body: unknown;
  prefer: string | null;
};

type StubOpts = {
  deleteAnswer?: { status: number; body: string };
  insertAnswer?: { status: number; body: string };
};

/** Fake Supabase: the link-code table, the tenant row and the branding merge (kept in memory). */
function stubSupabase(opts: StubOpts = {}) {
  const calls: Call[] = [];
  let branding: Record<string, unknown> = { template_id: "panaderia" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({
        method,
        target: u.pathname + u.search,
        body,
        prefer: new Headers(init?.headers).get("prefer"),
      });
      if (u.pathname === "/rest/v1/telegram_link_codes") {
        if (method === "DELETE") {
          return new Response(opts.deleteAnswer?.body ?? null, {
            status: opts.deleteAnswer?.status ?? 204,
          });
        }
        if (opts.insertAnswer) {
          return new Response(opts.insertAnswer.body, {
            status: opts.insertAnswer.status,
          });
        }
        const sent = body as { code: string; tenant_id: string };
        return Response.json(
          [
            {
              code: sent.code,
              tenant_id: sent.tenant_id,
              created_at: "2026-11-09T10:00:00.000Z",
              expires_at: EXPIRES_AT,
              used_at: null,
            },
          ],
          { status: 201 },
        );
      }
      if (u.pathname === "/rest/v1/rpc/tenant_branding_merge") {
        const patch = (body as { p_patch: Record<string, unknown> }).p_patch;
        branding = { ...branding, ...patch };
        return Response.json(branding);
      }
      if (method === "GET" && u.pathname === "/rest/v1/tenants") {
        return Response.json([
          { id: TENANT, slug: "horno", branding, tenant_integrations: [] },
        ]);
      }
      return new Response("unexpected call", { status: 500 });
    }),
  );
  return { calls };
}

const touchedChecklist = (calls: Call[]) =>
  calls.some((c) => c.target === "/rest/v1/rpc/tenant_branding_merge");

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("newLinkCode", () => {
  it("makes 24-character URL-safe codes that never repeat", () => {
    const codes = Array.from({ length: 100 }, () => newLinkCode());
    for (const c of codes) expect(c).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(new Set(codes).size).toBe(100);
  });
});

describe("telegramLinks", () => {
  it("builds the personal-chat link and the group link of the bot", () => {
    expect(telegramLinks(BOT, CODE)).toEqual({
      personal: "https://t.me/mi_bot_de_avisos?start=" + CODE,
      group: "https://t.me/mi_bot_de_avisos?startgroup=" + CODE,
    });
  });
});

describe("startTelegramLink", () => {
  const run = (e: AgencyApiEnv = env) =>
    startTelegramLink(e, TENANT, { newCode: () => CODE });

  it.each([
    ["is missing", undefined],
    ["is blank", "   "],
    ["is too short", "abc"],
    ["has spaces", "agency auto bot"],
    ["is too long", "a".repeat(33)],
    ["is only an @", "@"],
  ])(
    "fails with config_telegram_bot_username and never calls Supabase when the bot name %s",
    async (_label, bot) => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);
      const err = await run({
        ...fakeEnv,
        ...(bot === undefined ? {} : { TELEGRAM_BOT_USERNAME: bot }),
      }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toMatchObject({
        code: "config_telegram_bot_username",
        status: 500,
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it("treats a bot name with a leading @ like one without it", async () => {
    stubSupabase();
    const out = await run({
      ...fakeEnv,
      TELEGRAM_BOT_USERNAME: "@mi_bot_de_avisos",
    });
    expect(out.links).toEqual({
      personal: "https://t.me/mi_bot_de_avisos?start=" + CODE,
      group: "https://t.me/mi_bot_de_avisos?startgroup=" + CODE,
    });
  });

  it("clears the owner's unused codes, stores the new one and only then marks the checklist", async () => {
    const { calls } = stubSupabase();
    await run();
    const writes = calls
      .filter((c) => c.method !== "GET")
      .map((c) => `${c.method} ${c.target}`);
    expect(writes).toEqual([
      `DELETE /rest/v1/telegram_link_codes?tenant_id=eq.${TENANT}&used_at=is.null`,
      "POST /rest/v1/telegram_link_codes",
      "POST /rest/v1/rpc/tenant_branding_merge",
    ]);
    const insert = calls.find(
      (c) => c.method === "POST" && c.target === "/rest/v1/telegram_link_codes",
    );
    expect(insert?.body).toEqual({ code: CODE, tenant_id: TENANT });
    expect(insert?.prefer).toBe("return=representation");
  });

  it("answers with the links of the new code, the expiry the database stored and the checklist step done", async () => {
    stubSupabase();
    const out = await run();
    expect(out.links).toEqual({
      personal: "https://t.me/mi_bot_de_avisos?start=" + CODE,
      group: "https://t.me/mi_bot_de_avisos?startgroup=" + CODE,
    });
    expect(out.expires_at).toBe(EXPIRES_AT);
    expect(out.provisioning.telegram_connected).toBe(false);
    const steps = out.provisioning.provisioning.steps;
    expect(steps.find((s) => s.id === "telegram_link")?.status).toBe("done");
    expect(steps.filter((s) => s.status === "pending")).toHaveLength(5);
  });

  it("generates its own random code when none is injected", async () => {
    stubSupabase();
    const out = await startTelegramLink(env, TENANT);
    expect(out.links.personal).toMatch(
      /^https:\/\/t\.me\/mi_bot_de_avisos\?start=[A-Za-z0-9_-]{24}$/,
    );
    expect(out.links.group).toMatch(
      /^https:\/\/t\.me\/mi_bot_de_avisos\?startgroup=[A-Za-z0-9_-]{24}$/,
    );
  });

  it("an unknown tenant is tenant_not_found (404) and the checklist is left alone", async () => {
    const { calls } = stubSupabase({
      insertAnswer: { status: 409, body: JSON.stringify({ code: "23503" }) },
    });
    await expect(run()).rejects.toMatchObject({
      code: "tenant_not_found",
      status: 404,
    });
    expect(touchedChecklist(calls)).toBe(false);
  });

  it("a failed insert stops everything: no link comes back for a code that was not stored", async () => {
    const { calls } = stubSupabase({
      insertAnswer: { status: 500, body: "db down" },
    });
    const err = await run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(touchedChecklist(calls)).toBe(false);
  });

  it("if the old codes cannot be cleared it stops before creating a new one", async () => {
    const { calls } = stubSupabase({
      deleteAnswer: { status: 500, body: "db down" },
    });
    await expect(run()).rejects.toThrow();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});

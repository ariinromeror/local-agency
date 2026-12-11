import { describe, expect, it } from "vitest";
import type { ProvisioningPayload } from "./api";
import {
  chatChangedSince,
  chatMark,
  nextPollDelay,
  TELEGRAM_POLL_LIMIT_MS,
  TELEGRAM_POLL_MS,
} from "./telegram-panel";

function payload(
  telegramConnected: boolean,
  chatStepStamp?: string,
): ProvisioningPayload {
  return {
    provisioning: {
      version: 1,
      steps: [
        { id: "site_url", label: "URL web", status: "done" },
        {
          id: "telegram_chat_id",
          label: "Chat del dueño",
          status: chatStepStamp ? "done" : "pending",
          ...(chatStepStamp ? { updated_at: chatStepStamp } : {}),
        },
      ],
    },
    progress: { done: 1, total: 2, pending: 1, blocked: false },
    site_url: null,
    telegram_connected: telegramConnected,
  };
}

describe("nextPollDelay", () => {
  it("polls every 5 seconds while the 10 minutes have not passed", () => {
    expect(nextPollDelay(0, 0)).toBe(5000);
    expect(nextPollDelay(0, 595_000)).toBe(5000);
    expect(nextPollDelay(1_000, 1_000 + 599_999)).toBe(5000);
  });

  it("stops (null) once 10 minutes have passed", () => {
    expect(nextPollDelay(0, 600_000)).toBeNull();
    expect(nextPollDelay(0, 700_000)).toBeNull();
  });

  it("exposes the two numbers it is built on", () => {
    expect(TELEGRAM_POLL_MS).toBe(5000);
    expect(TELEGRAM_POLL_LIMIT_MS).toBe(600_000);
  });
});

describe("chatChangedSince", () => {
  const T1 = "2026-11-09T10:00:00.000Z";
  const T2 = "2026-11-09T10:07:00.000Z";

  it("first connection: waiting while there is no chat, done as soon as there is one", () => {
    const before = chatMark(payload(false));
    expect(chatChangedSince(before, chatMark(payload(false)))).toBe(false);
    expect(chatChangedSince(before, chatMark(payload(true, T2)))).toBe(true);
  });

  it("changing the chat: already connected, so it keeps waiting until the chat step is touched again", () => {
    const before = chatMark(payload(true, T1));
    expect(chatChangedSince(before, chatMark(payload(true, T1)))).toBe(false);
    expect(chatChangedSince(before, chatMark(payload(true, T2)))).toBe(true);
  });

  it("never says changed when the chat is no longer connected", () => {
    const before = chatMark(payload(true, T1));
    expect(chatChangedSince(before, chatMark(payload(false)))).toBe(false);
  });
});

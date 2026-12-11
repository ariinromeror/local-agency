/**
 * Groq intent classifier scaffolding (fase 5E / ADR-009).
 * Does NOT compute prices or approve orders. Safe to import from Worker/n8n later.
 */

import { z } from "zod";

export const groqIntentSchema = z.enum([
  "menu",
  "hours",
  "order_status",
  "human",
  "unknown",
]);

export type GroqIntent = z.infer<typeof groqIntentSchema>;

export const groqClassifyResultSchema = z.object({
  intent: groqIntentSchema,
  confidence: z.number().min(0).max(1).optional(),
});

export type GroqClassifyResult = z.infer<typeof groqClassifyResultSchema>;

/** System prompt file path convention (content lives in docs/prompts later). */
export const GROQ_INTENT_SYSTEM_PROMPT_REF =
  "docs/prompts/groq-intent-system.md" as const;

/**
 * Parse model JSON output. On failure → unknown (caller uses menu fallback).
 */
export function parseGroqIntentOutput(raw: string): GroqClassifyResult {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return groqClassifyResultSchema.parse(parsed);
  } catch {
    return { intent: "unknown" };
  }
}

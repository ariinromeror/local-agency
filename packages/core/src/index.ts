/**
 * Shared types, Zod contracts, order codes and wa.me helpers.
 * Implementations are added in later phases; this package must not import apps/*.
 */
export const CORE_PACKAGE_NAME = "@local-saas-engine/core" as const;

// Groq intent (phase 5E / list D) — deferred under src/_future until Fase 5E; not exported.
// export {
//   GROQ_INTENT_SYSTEM_PROMPT_REF,
//   groqClassifyResultSchema,
//   groqIntentSchema,
//   parseGroqIntentOutput,
//   type GroqClassifyResult,
//   type GroqIntent,
// } from "./_future/groq-intent.js";

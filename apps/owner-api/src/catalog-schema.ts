import {
  checkProductInput,
  isSkuShape,
  type ProductInput,
} from "@local-saas-engine/core/product-input";
import { ApiError } from "./http.js";

export type { ProductInput };
export { isSkuShape };

/**
 * Validates the body of POST /catalog and PUT /catalog/:sku (the rules live in
 * `@local-saas-engine/core/product-input`, shared with the CRM) and turns a rejection into the
 * `ApiError` the routes answer with.
 */
export function parseProductInput(raw: unknown): ProductInput {
  const out = checkProductInput(raw);
  if (out.ok) return out.value;
  if (out.code === "invalid_product") {
    throw new ApiError("invalid_product", 400, out.field);
  }
  throw new ApiError("invalid_body", 400);
}

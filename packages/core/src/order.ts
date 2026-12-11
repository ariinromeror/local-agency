/**
 * Cart / order contracts for web (localStorage) and n8n (later phases).
 * Prices are never trusted from the client; totals are orientative until server recalc.
 *
 * This file only re-exports: the code lives in order-code, phone, order-message,
 * checkout-fields and checkout-validation (audit AR-07). Import paths stay valid.
 */

export * from "./order-code.js";
export * from "./phone.js";
export * from "./order-message.js";
export * from "./buyer-message.js";
export * from "./checkout-fields.js";
export * from "./checkout-validation.js";

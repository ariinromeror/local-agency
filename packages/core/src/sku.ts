/**
 * Business SKU format after trim + uppercasing:
 * starts with A-Z or 0-9, then up to 63 more of A-Z, 0-9, _ or - (length 2–64).
 */
export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;

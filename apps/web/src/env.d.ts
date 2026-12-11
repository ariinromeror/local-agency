/// <reference path="../.astro/types.d.ts" />
/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** Cloudflare Turnstile site key (public). Empty = no widget on /checkout. */
  readonly PUBLIC_TURNSTILE_SITE_KEY?: string;
  readonly PUBLIC_SITE_URL?: string;
  /** Build-time package: telegram_ops | whatsapp_cloud */
  readonly PUBLIC_ORDER_CHANNEL?: string;
  /** Business WhatsApp digits without + (wa.me). Public build config, not a secret. */
  readonly PUBLIC_BUSINESS_WA_NUMBER?: string;
  /**
   * Tenant fulfillment (matches tenants.fulfillment_methods):
   * pickup | delivery | both. Not a secret.
   */
  readonly PUBLIC_FULFILLMENT_METHODS?: string;
  /**
   * POST target for Nicho A orders (the order Worker).
   * No secrets — gateway signs with server env.
   */
  readonly PUBLIC_ORDER_SUBMIT_URL?: string;
  /**
   * Optional aggregate pageview beacon (consent required). No PII.
   */
  readonly PUBLIC_ANALYTICS_URL?: string;
  /** ISO 4217 currency of the business (same value as the Worker STORE_CURRENCY). Default USD. */
  readonly PUBLIC_STORE_CURRENCY?: string;
  /** Live catalog endpoint (Worker GET /catalog). Public, no secrets. */
  readonly PUBLIC_CATALOG_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

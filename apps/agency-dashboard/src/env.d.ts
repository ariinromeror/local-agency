/// <reference types="astro/client" />

interface ImportMetaEnv {
  readonly PUBLIC_AGENCY_API_URL: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

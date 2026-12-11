-- ADR-017: Google Calendar per tenant (external_id = calendarId).
-- OAuth tokens stay in n8n/env — never in this table or the browser.

alter table public.tenant_integrations
  drop constraint if exists tenant_integrations_kind_check;

alter table public.tenant_integrations
  add constraint tenant_integrations_kind_check
  check (kind in ('whatsapp', 'sheet', 'telegram', 'google_calendar'));

comment on table public.tenant_integrations is
  'Integrations by tenant. kind=google_calendar → external_id is calendarId. Secrets stay in n8n/env.';

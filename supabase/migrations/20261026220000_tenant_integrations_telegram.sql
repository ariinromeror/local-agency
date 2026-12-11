-- 4T.1: allow telegram ops chat per tenant (external_id = chat_id; secrets stay in env/n8n)
alter table public.tenant_integrations
  drop constraint if exists tenant_integrations_kind_check;

alter table public.tenant_integrations
  add constraint tenant_integrations_kind_check
  check (kind in ('whatsapp', 'sheet', 'telegram'));

comment on table public.tenant_integrations is
  'Integrations by tenant. kind=telegram → external_id is ops chat_id (Nicho A). Secrets stay in env/n8n.';

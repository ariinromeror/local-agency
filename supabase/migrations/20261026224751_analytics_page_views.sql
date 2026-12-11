-- Aggregate page views only (no PII). tenant_id + RLS in the same migration.
-- Inserts expected via service_role (gateway/n8n); members can SELECT.

create table public.analytics_page_views (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  path text not null,
  view_date date not null default (timezone('utc', now()))::date,
  view_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint analytics_page_views_count_check check (view_count >= 0),
  constraint analytics_page_views_path_check check (
    char_length(path) >= 1
    and char_length(path) <= 200
    and path like '/%'
  ),
  constraint analytics_page_views_tenant_path_date_unique
    unique (tenant_id, path, view_date)
);

create index analytics_page_views_tenant_id_idx
  on public.analytics_page_views (tenant_id);

create index analytics_page_views_tenant_date_idx
  on public.analytics_page_views (tenant_id, view_date desc);

comment on table public.analytics_page_views is
  'Aggregated page views per tenant/path/day. No PII. No query strings with identity.';

alter table public.analytics_page_views enable row level security;

create policy analytics_page_views_select_member
  on public.analytics_page_views
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- No insert/update/delete policies for authenticated: only service_role / backend.

-- Align analytics_page_views with payments-style grants (member select already exists)

revoke all on table public.analytics_page_views from anon;
grant select on table public.analytics_page_views to authenticated;
-- writes only via service_role / future controlled RPC

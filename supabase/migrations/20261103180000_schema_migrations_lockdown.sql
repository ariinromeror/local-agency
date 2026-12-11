-- BUG-018 / AUD-006: tooling table must not be readable by anon/authenticated
alter table if exists public.schema_migrations enable row level security;

revoke all on table public.schema_migrations from anon, authenticated;

-- No policies for anon/authenticated ⇒ deny by default under RLS.
-- service_role bypasses RLS (Supabase).

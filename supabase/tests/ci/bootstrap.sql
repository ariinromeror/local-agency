-- =============================================================================
-- Prepara una base PostgreSQL VACÍA para que se comporte como un proyecto de Supabase, de modo
-- que las migraciones y las pruebas SQL puedan ejecutarse en CI (ops/run-sql-tests.mjs --bootstrap).
--
-- Simula lo que Supabase ya trae: los roles de la API, el esquema auth (users, identities,
-- auth.uid(), auth.role()), el esquema extensions, los privilegios por defecto sobre public y la
-- API de pg_cron (cron.job, cron.schedule, cron.unschedule) —pg_cron real solo existe en
-- Supabase—. NO es Supabase: sirve para detectar regresiones de RLS, permisos y lógica SQL, y no
-- sustituye a ejecutar las pruebas en el proyecto real (`ops/apply-migrations.mjs --test ...`).
-- Nunca ejecutar contra una base real: crea roles y esquemas.
-- =============================================================================

-- Simulación local de lo que Supabase ya trae (roles, auth, privilegios por defecto).
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema extensions;
create extension if not exists pgcrypto with schema extensions;
create schema auth;
create table auth.users (
  instance_id uuid, id uuid primary key default gen_random_uuid(), aud text, role text,
  email text, encrypted_password text, email_confirmed_at timestamptz,
  raw_app_meta_data jsonb, raw_user_meta_data jsonb,
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create function auth.uid() returns uuid language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $f$;
create function auth.role() returns text language sql stable as $f$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'))::text $f$;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
grant select on auth.users to service_role;
-- Privilegios por defecto que Supabase concede a roles de la API sobre objetos nuevos de public:
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
-- Usuarios de prueba que en el proyecto real se crean desde el panel:
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),'authenticated','authenticated','prueba-a@ejemplo.com','x',now(),'{}','{}'),
       ('00000000-0000-0000-0000-000000000000', gen_random_uuid(),'authenticated','authenticated','prueba-b@ejemplo.com','x',now(),'{}','{}');
-- La crea ops/apply-migrations.mjs (ensureMigrationsTable) antes de aplicar nada:
create table public.schema_migrations (filename text primary key, applied_at timestamptz not null default now());
create table auth.identities (
  id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade,
  identity_data jsonb, provider text, provider_id text, last_sign_in_at timestamptz,
  created_at timestamptz, updated_at timestamptz
);
-- Simulación de la API de pg_cron (la extensión real no está instalada en este entorno).
-- schedule(nombre, cron, comando) hace upsert por nombre, como pg_cron >= 1.3.
create schema cron;
create table cron.job (
  jobid bigserial primary key, schedule text not null, command text not null,
  nodename text not null default 'localhost', nodeport integer not null default 5432,
  database text not null default current_database(), username text not null default current_user,
  active boolean not null default true, jobname text unique
);
create function cron.schedule(job_name text, schedule text, command text) returns bigint
language sql as $f$
  insert into cron.job (jobname, schedule, command) values (job_name, schedule, command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid $f$;
create function cron.unschedule(job_name text) returns boolean language plpgsql as $f$
begin
  delete from cron.job where jobname = job_name;
  if not found then raise exception 'could not find valid entry for job ''%''', job_name; end if;
  return true;
end $f$;

-- Simulación mínima de Supabase Storage: la tabla de buckets (la migración catalog_panel inserta ahí
-- el bucket público catalog-photos) y la de archivos (la usa catalog_photo_quota_left). Las columnas
-- son las del Storage real.
create schema storage;
create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[],
  created_at timestamptz default now(), updated_at timestamptz default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid,
  metadata jsonb, created_at timestamptz default now(), updated_at timestamptz default now()
);
